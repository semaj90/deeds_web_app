# Parent Atlas Pass Fabric — Detailed Tasks

**STATUS (2026-08-11)**: PF0-PF3 verified DONE via direct source read of
`sveltekit-frontend/src/lib/server/analysis/{worker.ts,analysis-jobs.ts}`.
Skip to PF4. Do not re-implement claimBatch/gate-fill/LISTEN-NOTIFY — they
already work as specified and correctly.

**Verification addendum (2026-09-27)**: `claimBatch` previously coerced a
zero/invalid limit to `LIMIT 1`, despite the worker currently skipping zero
free slots. It now returns an empty batch before querying for non-positive or
non-finite capacity. The isolated mocked boundary suite passes 6/6, including
four-row/one-query and invalid-capacity cases. This is application/fixture
proof only; PostgreSQL locking, concurrent workers, and notification latency
remain unproven and no live database was contacted.

## P0 UPDATE (2026-08-11, later same day): identity collision is worse than "disconnected" — it's a 3-WAY FORMAT SPLIT

Earlier framing was "a resolver exists (`packet-key-builder.ts`) and a
writer exists (`semantic-packet-writer.ts` / the newer live-wired
`analysis-pass-results.ts` ledger), they're just not connected." That's
still true, but a third scan (reviewing parallel work that landed mid-session
from another agent/process) found the actual live picture is worse:
**at least three incompatible `packet_key` formats coexist in live code**,
not two:

| Format | Example | Source | Live usage |
|---|---|---|---|
| `pkt:<workspaceId>:<32hex>` | `pkt:default:7ebdc697...` | `compute-packet-key.ts` | **Orphaned** — zero real callers (confirmed session 198) |
| `<64hex>` raw, no prefix | `a3f9...` (64 chars) | `packet-key-builder.ts` | Live — 2 real callers (`mcp-tool-implementations.ts`, `tasks/semantic-packets.ts`), barrel-exported |
| `ace:packet:<12hex>` | `ace:packet:c115e487d04d` | Unclear single origin — used across `ace-packet-store.ts`, `feature-context-cache.ts`, `phase110-end-to-end-retrieval-flow.ts`, `acp/packet-assembler.ts`, `ai/ace-builder.ts`, `ai/engram-registry.ts`, and more (10+ files from one quick grep, likely more) | **Live, high-volume** — appears to be the de facto dominant format across the ACE subsystem by file count, and is what `docs/reports/pos-concept-tagging-lane-proof.json`'s real proof run actually used (`packetKey: "ace:packet:c115e487d04d"`) |

**This changes the P0 remediation shape.** It is no longer "wire resolver A
into writer B." It is: **decide which of (at least) three schemes is
canonical, or define a new `PacketIdentityV1` that all three collapse into,
then migrate every producer and consumer to it.** The `ace:packet:` format
being both highest-volume AND the one real proof data (POS/concept-tagging
lane) actually emitted suggests it may be the pragmatic default to
standardize on — but that's a judgment call requiring:
1. Find whatever generates `ace:packet:<12hex>` — likely a short-hash
   truncation of something, not yet traced to its source function this
   session (unlike the other two, whose generator functions were read in
   full). **Next session: `grep -rn "'ace:packet:'" src/lib/server` to find
   the actual construction site(s) — plural, since 10+ files use the
   prefix, worth checking if they all construct it the same way or if this
   is itself several ad-hoc constructions sharing a string prefix by
   convention rather than one shared function.**
2. Check whether `ace:packet:<12hex>` derivation is deterministic (same
   source → same key) or contains any non-deterministic component (random,
   timestamp-based) — if the latter, it CANNOT be the canonical scheme
   regardless of usage volume, since PF-G0's core requirement is
   determinism.
3. Only after 1-2: decide canonical format, write a migration plan for the
   two/three non-canonical schemes' existing callers.

**This is a decision for a fresh session with full context** — it's a
real architectural choice (which identity scheme wins, or whether to unify
under a new one), not a mechanical fix. Flagging here so it's not
re-discovered as if new next time.

## FINAL CORRECTION (2026-08-11, same day, later): do NOT freeze PF4 semantics yet

Full detail: `memory/SESSION-198-FINAL-CORRECTIONS-PF4-SEMANTICS.md`. Short
version — the live pass ledger's dedup rule ("same pass_key → reuse
receipt, no new row") is only correct for **deterministic** passes. For
**stochastic** passes (confirmed: `summarization`, 5 different outputs from
identical input), the same identity legitimately produces multiple valid
executions — the current rule would silently return stale output for
those. Needs an `executionSemantics` field
(`deterministic_idempotent | stochastic_history | observed_event`) on
`AtlasPassDefinition`, resolved BEFORE the partial UNIQUE index (already
applied, safe for legacy NULL-revision rows, but NOT proven correct once
new rows start populating revisions — could reject legitimate future
stochastic executions).

**Corrected gate order (supersedes the P0→PF4→L2A jump stated above)**:
```
1. PF4C — prove pass_key semantics
2. Add executionSemantics enum to AtlasPassDefinition
3. Separate deterministic replay from stochastic execution history
4. Decide fate of the partial UNIQUE index
5. Define analysis_pass_current materialization (uniqueness belongs HERE,
   not on the append-only analysis_pass_results table)
6. Move/confirm HLL breadth telemetry as a derived projection, NOT owned by
   the canonical AtlasEvent contract (separate boundary violation found in
   event-hypergraph-contract.ts's telemetry extension)
7. Live Valkey HLL materializer
8. Exact baseline receipt
9. Recommendation promotion guard
```
Also flagged: `atlas/tensors/telemetry-breadth-contract.ts` and
`latent-lod-contract.ts` naming/location risk taxonomy collision with
model-space concepts (MHA/KV/SSM/MLA latent state) — rename/relocate, not
urgent but should happen before more code references these paths.

## PF4C RESOLVED (2026-08-11, continued): pass_key semantics proven, precisely

Read `buildAnalysisPassInputHash()` exactly (analysis-pass-results.ts:63-83):

```typescript
const canonical = {
  analysisJobId: input.analysisJobId,   // ← per-job UUID
  evidenceId: input.evidenceId,          // ← per-job
  caseId: input.caseId ?? null,
  jobType: input.jobType,
  packetKey: input.packetKey ?? null,
  sourceRef, sourceRevision, workspaceRevision, representationRevision,
  family, passName, passRevision, producerId, producerRevision,
  backend, backendVersion, device,
};
return sha256Hex(stableStringify(canonical));  // → pass_key
```

**Finding**: `analysisJobId` and `evidenceId` are both hashed into
`pass_key`. Since `analysisJobId` is a unique UUID per enqueued job,
**`pass_key` is currently scoped to a single job execution, not to a
logical `(packetKey, sourceRevision, passName, passRevision, inputHash)`
identity that could be shared across multiple different jobs computing
"the same" pass.**

**Concrete consequence**: two different jobs (different `analysisJobId`)
running `jobType='summarization'` against the identical packet/content get
**different `pass_key` values** and both insert as new rows — zero dedup
across jobs. This is also why the earlier duplicate-classification query
had to `GROUP BY (packet_key, pass_type, input_hash)` rather than
`pass_key` to find the 1,272 logical duplicate groups — `pass_key` itself
doesn't group them, because job identity is baked into the hash. The
POS-tagging proof run's `inserted: false, rowId: 11118` only demonstrates
"re-running the exact same job/evidenceId pair is idempotent" — it does
NOT demonstrate "the same logical pass computed by two different jobs
dedupes," which is the actual property PF9 (incremental eligibility) needs.

**This directly explains and justifies Correction 1's proposed fix
(`executionSemantics` on `AtlasPassDefinition`) — but sharpens it**: the
real gap isn't just "some passes are stochastic" — it's that **the current
`pass_key` formula structurally cannot express logical-pass identity at
all**, regardless of whether the pass is deterministic or stochastic,
because job/evidence identity always wins the hash. Two fixes are needed,
not one:

1. **Separate `PassIdentity` from `PassExecution` hashing** (as designed
   throughout this whole session's memory files): compute TWO hashes, not
   one —
   ```typescript
   // Logical identity — NO job/evidence-specific fields
   passIdentityHash = sha256({ packetKey, sourceRevision, passName,
     passRevision, inputHash })
   // Execution identity — the current formula, keeps analysisJobId/evidenceId
   passExecutionHash = sha256({ analysisJobId, evidenceId, ...everything })
   ```
   Store both on each row. `pass_key` (current column) becomes the
   execution-level idempotency key (correctly prevents duplicate-job-retry
   inserts, which is a real and worth-keeping property) — but eligibility/
   dedup queries (PF9) must query by the NEW `passIdentityHash`, not
   `pass_key`.
2. **Then** apply `executionSemantics` (Correction 1) to decide, for a
   given `passIdentityHash`, whether a NEW execution should be
   short-circuited (deterministic_idempotent) or always allowed
   (stochastic_history/observed_event) when one already exists for that
   identity.

**PF4C status**: `PASS_KEY_SEMANTICS_PROVEN = true`: `pass_key` is the
job/execution retry key; `pass_identity_hash` is a separate logical identity.
The logical identity is now emitted only when the caller supplies a stable
`inputHash`; an absent/blank input hash remains `NULL` instead of silently
falling back to the job-scoped execution hash. `PASS_IDENTITY_PROVEN` applies
only to explicitly qualified inputs; population and consumer coverage remain
separate open gates.

## STEPS 2-3 APPLIED (2026-08-11, same day): executionSemantics wired

- `src/lib/server/db/schema/analysis-pass-results.ts`: added
  `passIdentityHash` column (additive, nullable) + `buildAnalysisPassIdentityHash()`
  (logical fields only, no job/evidence identity) + `PassExecutionSemantics`
  type + `KNOWN_PASS_EXECUTION_SEMANTICS` registry
  (`ast_symbols`/`pos_tagging`/`pos-concept-tagging-lane.v1` = deterministic,
  `summarization`/`entity_extraction`/`forensics` = stochastic, unlisted
  defaults to `observed_event` — the safe default, never silently
  short-circuits a real execution) + `resolveExecutionSemantics()`. Wired
  into `normalizeAnalysisPassLedgerInput()` so every new row gets both hashes.
- **Live DB**: `ALTER TABLE analysis_pass_results ADD COLUMN IF NOT EXISTS
  pass_identity_hash TEXT` + matching index — applied, additive, verified
  via `\d analysis_pass_results`.
- `src/lib/server/analysis/analysis-pass-results.ts`'s
  `recordAnalysisPassResult()`: now actually consults
  `resolveExecutionSemantics(input.passName)` before inserting. For
  `deterministic_idempotent` passes, checks for an existing row by
  `passIdentityHash` and reuses it (`inserted: false`) instead of inserting.
  For `stochastic_history`/`observed_event`, always inserts a new row
  (previous behavior, now correctly the explicit default rather than the
  only behavior).
- Typecheck: zero new errors (one pre-existing `TS2352` at a shifted line
  number, confirmed identical to the pre-session baseline).
- **Manual migration file** (`drizzle/manual/analysis_pass_results.sql`,
  the "mirrors live DB shape" contract) updated to match.

**Not yet done**: `KNOWN_PASS_EXECUTION_SEMANTICS` is a small hardcoded
registry, not yet the full `AtlasPassDefinition` (owner/truthClass/
executionClass/requires/invalidatesOn) design from earlier session-198
memory files — this is intentionally the minimal slice needed to unblock
correct replay behavior now; the fuller registry is still PF5/step-9+ work.

## STEP 4 APPLIED (2026-08-11, same day): partial UNIQUE index dropped

**Decision**: `DROP INDEX analysis_pass_results_identity_uq`. Reasoning:
- It enforced uniqueness on `(packet_key, source_revision, pass_type,
  pass_revision, input_hash)` — the wrong key composition (predates
  `passIdentityHash`, uses `pass_type` not `passName`/`passRevision`
  consistently) and the wrong surface (the append-only history table,
  not a materialization).
- It would have silently started rejecting legitimate stochastic
  re-executions the moment the live worker began populating
  `source_revision`/`pass_revision` broadly (currently only 3 rows had
  both populated — checked live before dropping, confirmed minimal blast
  radius).
- A blind DB `UNIQUE` constraint structurally cannot be execution-semantics
  aware (deterministic vs. stochastic vs. observed-event) — that logic now
  correctly lives in `recordAnalysisPassResult()`'s application-level check
  (step 2-3, applied above), not in a constraint.

**Verified live**: `\d analysis_pass_results` — index absent, zero errors.
Uniqueness enforcement now correctly deferred to step 5
(`analysis_pass_current` materialization), which can consult
`resolveExecutionSemantics()` when deciding what counts as "the current
eligible row" per logical `passIdentityHash` — something a DB constraint
alone cannot express.

**Remaining in the corrected order**: steps 5-9 — `analysis_pass_current`
materialization view, HLL/event-hypergraph boundary fix (Correction 3),
live Valkey HLL materializer, exact baseline receipt, recommendation
promotion guard.

## PF0: Audit Current Worker Behavior (30m) — ✅ DONE

**Findings** (worker.ts:176-234, analysis-jobs.ts:171-240):
- `pollOnce()` iterates `stageConfig` (4 job types today), computes
  `freeSlots = concurrency - gate.activeCount - gate.pendingCount`, calls
  `claimBatch(jobType, freeSlots)` — full batch claimed atomically.
- `claimBatch` uses `WITH picked AS (... FOR UPDATE SKIP LOCKED) UPDATE ... RETURNING`
  — textbook correct, no race.
- `POLL_MS = 30_000` (fallback only) + `pg_notify('atlas_analysis_jobs', ...)`
  on enqueue + `LISTEN` in `startNotificationListener()` — wake is near-instant.
- Crash recovery: `resetStaleJobs(10)` on `startWorker()`.
- Backoff: exponential 2s→32s on ECONNREFUSED / 57P03, rate-limited logging.
- Gap: only 4 job types wired (`entity_extraction`, `code_feature_registry`,
  `forensics`, `summarization`). No structural/linguistic/semantic pass names.
- Gap: no per-pass result ledger — `analysis_jobs.result` is job-lifecycle
  output, not a (packet_key, source_revision, pass_name, pass_revision,
  input_hash)-keyed idempotency record.

## DB-READY-TRISTATE-01: Startup Readiness Is Not a Repair Signal

- [ ] DB-READY-TRISTATE-01 — use one shared PostgreSQL readiness classifier
  for health routes and agentic repair admission. `STARTING` (including
  SQLSTATE `57P03` / `pg_isready` rejection) must remain retryable and must not
  create a repair task; successful query is `HEALTHY`; terminal connection
  failure is `UNAVAILABLE`.
  **Current evidence (2026-10-04):** implementation is wired through
  `sveltekit-frontend/src/lib/server/db/readiness.ts`,
  `sveltekit-frontend/src/routes/api/health/database/+server.ts`,
  `sveltekit-frontend/src/routes/api/health/ready/+server.ts`, and the
  repair-loop startup guard. Focused hermetic suites pass 24/24 across
  the classifier, both health routes, and repair-task suppression. This proves
  the code contract under injected states, not a live PostgreSQL crash-recovery
  event. Status: `WIRED_FOCUSED_TESTS_PASS`; no live outage was induced and no
  repair or database writes were performed. Keep the task open until the
  deployment/runtime health readback confirms the intended stable JSON and
  retry semantics without creating repair work during a real startup window.
  **Live readback (2026-10-04):** GET `/api/health/database` returned stable
  `healthy` / `OK`, SQLSTATE null, and both pools healthy. GET
  `/api/health/ready` initially returned 500 because an absent optional Engram
  URL was interpolated into a global `fetch`. The route now uses SvelteKit's
  request-scoped fetch, guards missing URLs, and turns rejected/timeout probes
  into fallback states; the ready response now returns 200 with PostgreSQL
  healthy and optional Engram unavailable. The two health route suites pass
  6/6. This is current healthy-state readback only; no live `57P03` startup or
  repair-suppression event was induced.
  **Focused rerun (2026-10-06):** classifier 10/10, database health route
  9/9, ready route 4/4, and repair-loop startup guard 1/1 pass (24/24).
  The combined Vitest invocation stalled before reporting; rerunning the
  suites individually/bounded completed successfully. This reconfirms the
  injected-state contract only. The live 2026-10-04 healthy-state readback
  remains the latest runtime evidence; no current live startup/recovery
  transition or repair suppression was induced. Keep the checkbox open.
  **Current live readback (2026-10-06):** GET `/api/health/database` returned
  HTTP 200 with `healthy` / `OK`; GET `/api/health/ready` returned HTTP 200
  with `ready=true`, PostgreSQL healthy, Ollama healthy, and optional Engram
  embedding unavailable. This is a healthy-state observation only; no
  `57P03` event or repair admission was triggered. Keep the gate open and do
  not induce an outage for proof.
  **Fresh live healthy-state readback (2026-10-06):** GET
  `http://127.0.0.1:5173/api/health/database` returned 200 with stable
  `healthy` / `OK`, null SQLSTATE, `retryable=false`, and both application
  and admin pools healthy. GET `/api/health/ready` returned 200 with
  `ready=true`; PostgreSQL, Redis, Qdrant, and Ollama probes succeeded while
  optional Neo4j and Engram probes were unavailable. This confirms the current
  healthy-state response shape only. No outage/recovery transition was
  induced, no repair suppression event was observed, and no writes were
  performed; keep the gate open.
  **Follow-up probe (2026-10-06):** a new GET to
  `/api/health/database` did not return within the 10-second client timeout;
  bounded `curl` probes to both `/` and `/api/health/database` then timed out
  after 5 seconds with no HTTP response. The Vite listener exists, but its
  process is not serving these requests in this probe. Separately, Docker
  reports `legal-ai-postgres` healthy and `pg_isready` inside it reports
  accepting connections. The `/api/health/ready` result was not obtained.
  This isolates the observation to an unresponsive app HTTP path; it does not
  prove PostgreSQL is unavailable or recovering. Keep prior successful API
  health responses historical only; current API health is `NOT_VERIFIED`.
  **Recheck superseding the transient timeout (2026-10-06 local):** GET
  `http://127.0.0.1:5173/api/health/database` returned HTTP 200 with
  `healthy` / `OK`, `sqlstate=null`, `retryable=false`, and both pools healthy
  (response timestamp `2026-10-07T00:47:23.585Z`). GET
  `/api/health/ready` timed out at the 3-second client bound, then the same
  read-only request returned HTTP 200 within the 15-second bound with
  `ready=true`; PostgreSQL readiness was healthy, Redis/Qdrant/Ollama probes
  succeeded, and optional Engram was unavailable. The Ollama readiness probe
  proves `/api/tags` reachability, not model residency; the independent
  `/api/ps` read returned an empty model list in the same session. This
  supersedes the prior
  `current API health is NOT_VERIFIED` observation for the successful response
  time only. No outage or `57P03` was induced; no repair task or write was
  observed. The tri-state startup/recovery suppression gate remains open.
  Focused readiness/classifier, both route, and repair-loop suppression suites
  were rerun separately and pass 24/24. No service restart, outage induction,
  or datastore mutation was done.
  **Latest ready-route GET (2026-10-07T01:10:08.632Z):** HTTP 200,
  `ready=true`, PostgreSQL `healthy` / `OK` / `retryable=false`; Redis, Qdrant,
  and Ollama probes succeeded, while optional Engram embedding was unavailable.
  This confirms only the healthy response path. No `57P03`/recovery transition
  was induced, and no repair-task suppression event or database write was
  observed; `DB-READY-TRISTATE-01` remains open for the real startup-window
  runtime proof (do not induce an outage just to produce it).
  **Fresh live healthy-only readback (2026-10-07T20:26Z):** GET
  `http://127.0.0.1:5173/api/health/database` returned HTTP 200 with
  `healthy` / `OK`, null SQLSTATE, `retryable=false`, and both pools healthy.
  GET `/api/health/ready` returned HTTP 200 with `ready=true`; PostgreSQL,
  Redis, Qdrant, Neo4j, and Ollama probes succeeded, while optional Engram
  embedding was unavailable. This is a healthy-state observation only; no
  `57P03` transition, repair-suppression event, or write was observed. The
  real startup/recovery gate remains open.
  **Focused regression rerun (2026-10-06 local):** Vitest ran
  `readiness.spec.ts`, both health-route suites, the database route suite, and
  `repair-loop-startup-guard.spec.ts`: 5 files / 27 tests passed. The
  `57P03` cases are injected/mocked; this does not prove a live PostgreSQL
  startup transition or production repair suppression. No database outage or
  datastore write was performed.
  **Subsequent live healthy-only readback (2026-10-06 local):** GET
  `/api/health/database` returned HTTP 200 in 572 ms with stable
  `healthy` / `OK`, null SQLSTATE, `retryable=false`, and both pools healthy
  (server timestamp `2026-10-07T02:57:09.875Z`). GET `/api/health/ready`
  returned HTTP 200 in 177 ms with `ready=true`; Postgres, Redis, Qdrant,
  Neo4j, and Ollama probes succeeded, while optional Engram embedding was
  unavailable. This adds a fresh healthy-state runtime observation only; no
  `57P03` transition or repair-suppression event was observed or induced, and
  no writes were performed. Keep the gate open.
  **PostgreSQL container readback (2026-10-07):** Docker reported
  `legal-ai-postgres` as running and healthy; `pg_isready -U legal_admin -d
  legal_ai_db` returned “accepting connections”. This is a database-level
  healthy-state check only; the application health routes were not queried,
  and no startup/recovery transition, `57P03`, repair-suppression event, or
  datastore write was observed or induced. `DB-READY-TRISTATE-01` remains
  open.
  **Fresh application health readback (2026-10-07):** GET
  `/api/health/database` returned `healthy`, `reason=OK`, `sqlstate=null`,
  `retryable=false`, and both pools healthy. GET `/api/health/ready` returned
  `ready=true`; PostgreSQL and required Ollama passed, optional Redis/Qdrant/
  Neo4j passed, and optional Engram embedding was unavailable after its bounded
  3-second probe. This confirms the current healthy response only; no
  startup-window `57P03`, recovery transition, repair suppression, or write was
  induced. Keep `DB-READY-TRISTATE-01` open.
  **Focused failure-state rerun (2026-10-07):** six readiness, health-route,
  and repair-loop suites passed (31/31). The `57P03` and unavailable cases are
  injected fixtures; this proves deterministic classification/suppression
  behavior in tests, not a live PostgreSQL startup/recovery transition or
  production repair suppression. No outage or datastore write was induced.
  **Repair-loop suppression correction (2026-10-07):** source review found
  `scripts/agents/repair-loop.ts` skipped only `STARTING`, despite the shared
  classifier marking `ECONNREFUSED` and other known transients retryable. The
  loop now calls `shouldCreateRepairTask()` before repair classification,
  filesystem task-card creation, or PostgreSQL upsert; retryable and healthy
  states are suppressed, while non-retryable unavailable events remain
  eligible for classification. The shared classifier also recognizes
  `57P03` embedded in persisted error strings and preserves it as the SQLSTATE.
  Regression coverage asserts `57P03` and `ECONNREFUSED` suppression precedes
  repair side effects. Five focused suites passed (29/29). This is code/fixture
  proof only; no outage or live repair event was induced, so the deployment
  runtime portion remains open.
  **Fresh application readback (2026-10-07T23:03:30Z):** read-only GET to
  `http://127.0.0.1:5173/api/health/database` returned `healthy`,
  `reason=OK`, `sqlstate=null`, `retryable=false`, and both application/admin
  pools healthy. This confirms the current healthy path only; no live startup
  transition, repair-suppression event, or write was observed or induced.
  Keep `DB-READY-TRISTATE-01` open.
  **Latest live readback (2026-10-07T23:32:11Z):** bounded GETs returned
  `/api/health/database` HTTP 200 (`healthy`, `OK`, null SQLSTATE, both pools
  healthy) and `/api/health/ready` HTTP 200 (`ready=true`, PostgreSQL healthy;
  Redis/Qdrant/Neo4j/Ollama healthy; optional Engram embedding unavailable).
  Focused rerun of the readiness classifier, repair-loop guard, and three DB
  route suites passed 28/28 tests. This establishes current healthy behavior
  plus injected `57P03`/suppression fixtures only; no live startup transition,
  production repair-suppression event, outage, or write was induced. Keep
  `DB-READY-TRISTATE-01` open.

## PF0-OLD: Audit Current Worker Behavior (30m)

**Goal**: Establish baseline.

**Steps**:
1. Read `src/lib/server/atlas/analysis-worker.ts` pollOnce() loop
2. Count job types, gates, concurrency limits
3. Measure time per poll: `POLL_MS = 3000`
4. Check Postgres queries: HOW are jobs claimed?
5. Report:
   - Current max throughput (jobs/min)
   - Gate utilization (actual vs capacity)
   - Polling overhead

**Acceptance**: Baseline numbers captured.

---

## PF1: Implement claimBatch(jobType, freeSlots) (1h)

**Goal**: Replace single-claim with atomic batch claim.

**File**: `src/lib/server/atlas/analysis-worker.ts`

**Change**:

```typescript
// OLD (pollOnce)
for (const jobType of JOB_TYPES) {
  const job = await db.query(`SELECT * FROM analysis_jobs WHERE status='queued' AND job_type=$1 LIMIT 1`, [jobType]);
  if (job) executeJob(job);
}

// NEW (claimBatch)
async function claimBatch(jobType: JobType, limit: number) {
  const sql = `
    WITH picked AS (
      SELECT id FROM analysis_jobs 
      WHERE status = 'queued' AND job_type = $1 
      ORDER BY created_at ASC 
      LIMIT $2 
      FOR UPDATE SKIP LOCKED
    )
    UPDATE analysis_jobs j SET status = 'running', started_at = NOW(), updated_at = NOW()
    FROM picked WHERE j.id = picked.id 
    RETURNING j.*;
  `;
  return db.query(sql, [jobType, limit]);
}

// In pollOnce
for (const jobType of JOB_TYPES) {
  const freeSlots = cfg[jobType].concurrency - cfg[jobType].activeCount;
  if (freeSlots > 0) {
    const jobs = await claimBatch(jobType, freeSlots);
    for (const job of jobs) void executeJob(job);
  }
}
```

**Acceptance**:
- [x] Single Postgres query claims all free slots (source + mocked boundary proof; no live PostgreSQL claim)
- [x] Test: 4 free → 4 jobs claimed (not 1)
- [x] Test: 0 free → 0 jobs claimed (no error; invalid capacity short-circuits before DB call)

---

## PF2: Fill All Free Concurrency Slots (30m)

**Goal**: Each gate immediately filled to capacity.

**Change**: Update gate tracking in executeJob callback.

**Acceptance**:
- [ ] embed_gate: 0/3 → 3 jobs dispatched in one pollOnce call. Still open:
      the current `stageConfig` has no embedding job type, and this lane cannot
      be added until semantic writer/provenance ownership is authorized.
- [x] entity_gate: 0/2 → 2 jobs dispatched. `analysis-worker-wakeup.spec.ts`
      runs the actual poll loop with mocked queue/gate boundaries and confirms
      two entity jobs are admitted in one poll; job handlers are not invoked.
- [x] forensics_gate: 0/4 → 4 jobs dispatched. The same fixture confirms four
      forensics jobs are admitted in one poll; job handlers are not invoked.

---

## PF3: Add pg_notify/LISTEN Wake (1h)

**Goal**: Eliminate 3s polling latency.

**File**: `src/lib/server/atlas/analysis-worker.ts` + enqueue path

**Change**:

```typescript
// On enqueue (INSERT analysis_jobs)
await db.query(`
  INSERT INTO analysis_jobs (status, job_type, ...) VALUES (...)
  RETURNING id;
  SELECT pg_notify('atlas_analysis_jobs', json_build_object('job_type', $1)::text);
`, [jobType, ...]);

// Worker listener
db.on('notification', (msg) => {
  if (msg.channel === 'atlas_analysis_jobs') {
    void pollOnce(); // Wake immediately
  }
});

// Fallback: still poll every 30s
setInterval(pollOnce, 30_000);
```

**Acceptance**:
- [ ] Job enqueued → worker wakes in <100ms
- [x] Fallback poll fires every 30s. `sveltekit-frontend/tests/lane-contracts/analysis-worker-wakeup.spec.ts`
      starts the real worker with fake timers and verifies no second poll at
      29,999 ms and a poll at 30,000 ms. Job claims and PostgreSQL listener
      boundaries are mocked; this proves the timer contract, not live enqueue
      latency or PostgreSQL delivery. PF3's live wake-latency criterion remains
      open above.

---

## PF4: Add AnalysisPassResult Durable Ledger (1h) — CORRECTION: TABLE ALREADY EXISTS, ORPHANED

**Live discovery (2026-08-11)**: `analysis_pass_results` already exists in Postgres
(confirmed via `\d analysis_pass_results`) with columns: `id (bigint)`, `pass_key`,
`packet_key`, `source_ref`, `feature_id`, `pass_type`, `status`, `input_hash`,
`prompt_hash`, `model_name`, `temperature`, `max_tokens`, `output (jsonb)`,
`scores (jsonb)`, `index_push (jsonb)`, `provenance (jsonb)`, `created_at`,
`updated_at`. Indexes on `packet_key`, `(source_ref, feature_id)`,
`(pass_type, status)`, GIN on `output`/`provenance`.

**Gap found**: `grep -r "analysis_pass_results" sveltekit-frontend/src` → **zero
callers**. Same orphaned-table pattern as `atlas_packets` (Layer 2 Gate 1,
session 197) — schema exists, nothing reads or writes it.

**Also missing for idempotency**: no UNIQUE constraint (so duplicate
pass-attempts aren't rejected at the DB level), no `source_revision` /
`pass_revision` columns (so staleness can't be detected — `pass_type` +
`input_hash` alone can't tell "this packet changed since last run" from
"this is the same content, re-verify").

**My draft migration file** (`drizzle/manual/analysis_pass_results.sql`) used
different column names (`pass_name` vs `pass_type`, `producer`/`producer_revision`
not present live, `source_revision`/`pass_revision` not present live) — do NOT
apply it as-is; it would create a second incompatible ledger. Attempted apply
was a safe no-op: `CREATE TABLE IF NOT EXISTS` skipped (table already existed),
the two follow-on `CREATE INDEX` statements failed harmlessly (referenced
columns that don't exist on the live table) — zero schema damage.

**Real PF4 task, corrected**: `ALTER TABLE analysis_pass_results` to add
`source_revision TEXT`, `pass_revision TEXT`, and a `UNIQUE(packet_key,
source_revision, pass_type, pass_revision, input_hash)` constraint — extend
the existing table rather than create a parallel one. Then find/build the
writer (currently zero callers) before PF9 eligibility can use it.

**APPLIED (2026-08-11)**: `ADD COLUMN IF NOT EXISTS source_revision TEXT` and
`pass_revision TEXT` — both nullable, additive, zero data loss risk. Live now.

**BLOCKED — cannot add UNIQUE constraint yet**: pre-check found
`11076 total_rows`, `4173` duplicates on `(packet_key, source_revision,
pass_type, pass_revision, input_hash)`. Since the two new columns are NULL
on every existing row, and Postgres UNIQUE constraints treat NULL as never-
equal-to-NULL, adding the constraint now would (a) fail to reject the 4,173
existing duplicates it's meant to prevent, since they'd all differ only in
NULL columns that never collide, and (b) still let *future* NULL-revision
rows duplicate freely. **Do not add the UNIQUE constraint until**: either
(1) backfill `source_revision`/`pass_revision` on existing rows from whatever
governs packet identity, and dedupe the 4,173 conflicts (keep newest by
`updated_at`?), or (2) decide NULL revision means "legacy, no dedup" and only
enforce uniqueness on rows where both are NOT NULL (partial unique index:
`CREATE UNIQUE INDEX ... WHERE source_revision IS NOT NULL AND pass_revision
IS NOT NULL`). Recommend option 2 — lower risk, doesn't touch existing rows,
and any writer going forward should populate both fields anyway.

**APPLIED (2026-08-11)**: `CREATE UNIQUE INDEX analysis_pass_results_identity_uq
ON analysis_pass_results (packet_key, source_revision, pass_type, pass_revision,
input_hash) WHERE source_revision IS NOT NULL AND pass_revision IS NOT NULL;`
— live now. This is a **partial** index (only fires when both new revision
columns are populated), so it does NOT touch the 4,173 legacy NULL-revision
rows — no false invariant was enforced. Safe as applied.

## PF4 — DURABLE PASS RESULT IDENTITY (rewritten 2026-08-11, third pass)

**Invariant changed**: "one row per pass" → **logical pass identity ≠
execution attempt**. This table is an append-only execution ledger, not a
single-materialization cache. Do not force uniqueness onto it directly.
Replay behavior must be driven by pass definition semantics:
`deterministic_idempotent | stochastic_history | observed_event`.
Only deterministic idempotent passes may reuse an existing receipt as a
no-op. Stochastic history passes may create multiple legitimate executions
for the same logical identity.

```typescript
type PassIdentity = {
  packetKey: string;
  sourceRevision: string;
  passType: string;
  passRevision: string;
  inputHash: string;
};

type PassExecution = {
  executionId: string;
  identity: PassIdentity;
  attempt: number;
  backend?: string;
  backendVersion?: string;
  modelName?: string;
  startedAt: string;
  completedAt?: string;
  status: 'running' | 'success' | 'failed';
};
```

**DONE**
- [x] existing table discovered (`analysis_pass_results`, 11,076 rows)
- [x] orphaned-table/writer condition discovered (zero callers in `src/`)
- [x] `source_revision` column added (nullable, additive)
- [x] `pass_revision` column added (nullable, additive)
- [x] partial unique index applied — `WHERE source_revision IS NOT NULL AND
      pass_revision IS NOT NULL`, safe no-op on the 11,076 legacy rows
- [x] **PF4A classify historical duplicates** — full-population query (not
      just top-N eyeball):
      ```sql
      WITH dup_groups AS (
        SELECT packet_key, pass_type, input_hash, COUNT(*) AS rows,
               COUNT(DISTINCT md5(output::text)) AS output_versions,
               COUNT(DISTINCT model_name) AS models,
               COUNT(DISTINCT prompt_hash) AS prompts,
               COUNT(DISTINCT temperature) AS temperatures
        FROM analysis_pass_results
        GROUP BY packet_key, pass_type, input_hash HAVING COUNT(*) > 1
      )
      SELECT CASE
          WHEN output_versions=1 AND models=1 AND prompts=1 AND temperatures=1
            THEN 'A_identical_retry'
          WHEN output_versions>1 AND models=1 AND prompts=1 AND temperatures=1
            THEN 'B_repeated_execution_same_config'
          WHEN models>1 OR prompts>1 THEN 'C_producer_variant'
          ELSE 'UNCLASSIFIED' END AS bucket,
        pass_type, COUNT(*) AS group_count, SUM(rows) AS total_rows
      FROM dup_groups GROUP BY bucket, pass_type ORDER BY total_rows DESC;
      ```
      **Result**: 1,272 duplicate groups total (matches the 4,173 excess-row
      count exactly). **1,225/1,272 groups (97%) = bucket B**
      (`summarization`, same model/prompt/temperature, 5 distinct outputs —
      non-deterministic LLM sampling, real execution history). Remaining 47
      groups (`embedding`: 37, `cache_push`: 10) are `UNCLASSIFIED` — not yet
      broken down further, small enough not to block the conclusion.

**BLOCKED**
- [ ] PF4B — determine table semantics precisely: confirmed execution-history
      shape for `summarization`; classify the legacy `embedding`/`cache_push`
      duplicate population without inferring retry semantics from missing
      identity or revision fields.
      **Source trace refresh 2026-09-29 (historical; superseded below):**
      `analysis-pass-orchestrator.mts` is a legacy Gemma4-summary importer;
      the shared analysis worker calls `recordAnalysisPassResult` with
      configured `passName` and nullable lineage. That source-only search did
      not find the legacy producers and did not query the database.
      **Read-only source/provenance refresh 2026-10-04:** the 47 duplicate
      groups / 97 rows split into 10 `cache_push` groups / 20 rows, 10
      `embedding` groups / 20 rows, and 27 `embedding` groups / 57 rows:
      - The first 20 `cache_push` rows and 20 `embedding` rows are tagged
        `source=test_orchestrator` across 10 packets per pass. They match
        `scripts/atlas/phase-b-test-orchestrator.mts`, whose header says it
        logs test data without calling the model, whose writes require
        `--apply`, and whose embedding payload is synthetic test metadata
        declaring the canonical 768-D dimension (with only five sample
        coordinates, not a real or complete vector). Historical rows emitted
        by the older 384-D fixture remain unchanged and are not backfilled.
        The cache payload names `chrom97_context`. These are repeated test-
        harness inserts, not evidence for production retry or embedding
        semantics.
      - The remaining 57 duplicate embedding rows (27 groups) are tagged
        `source=queue_consumer_embedding_batch`; across all rows with that
        tag, the read-only census found 130 rows / 100 packets. They match
        `scripts/atlas/phase-b-queue-consumer-embedding-batch.mts`, which
        records 768-D embedding metadata. Its ledger insert omits `input_hash`
        and uses a constant `pass_key`; `queue_message_id` is synthesized
        from packet key plus `Date.now()`, not read from the broker. None of
        these rows has source/pass revision or prompt/producer identity. In
        the duplicate subset, 18 groups have one output version and 9 have
        two; repeated processing is visible, but redelivery versus intentional
        re-embedding/content change is not distinguishable. The consumer acks
        after ledger logging and summary update, so a crash in that interval
        could cause redelivery; no persisted broker message identity proves
        that this caused the observed rows.
      **PF4B-DIVERGENT-01 read-only evidence matrix 2026-10-04:** the nine
      embedding groups with multiple stored output-metadata versions contain
      21 rows. All nine have `input_hash`, `pass_identity_hash`,
      `source_revision`, `pass_revision`, and `prompt_hash` NULL; model tag is
      `embeddinggemma:latest` without artifact revision; temperature and
      max-tokens metadata are NULL. `provenance.source` is the same queue
      consumer label, but producer ID/revision and upstream execution/result
      references are absent. Per-row `queue_message_id` values differ, but
      source constructs these as `${packet_key}:${Date.now()}`; they are not
      verified broker/attempt IDs. Each group has two distinct stored output
      JSON hashes, differing in `embedding_norm`; the vector itself is not in
      this table, so vector divergence is unknown. Classify these as
      `DIVERGENT_OUTPUT_UNEXPLAINED` at metadata level and
      `SAME_INPUT`/producer/revision/execution semantics UNKNOWN. Do not infer
      retries from timestamps. Full row matrix:
      `docs/reports/pass-fabric-pf4b-divergent-embedding-matrix-20261004.md`.
      PF4B-DIVERGENT-01 = READ_ONLY_CENSUS_COMPLETE; duplicate semantics
      remain UNPROVEN.
      PF4B remains open; no deduplication, backfill, uniqueness change, or DB
      write was performed.
      PF4B remains open for those 27 queue-consumer groups. Do not collapse
      rows, infer deterministic idempotency, or apply one pass semantic to
      every `embedding` row based on this partial trace.
- [ ] PF4B-EMBED-01 — enforce `semantic_768` (EmbeddingGemma, 768-D) as the
      only canonical persisted embedding output for pass-fabric and canonical
      retrieval. Reject new 384-D writes at writer/contract boundaries;
      retain historical 384-D rows only for explicit legacy reads. The
      `phase-b-test-orchestrator.mts` sample is synthetic metadata, not proof
      of a valid 768-D vector writer. Partial route proof (2026-10-04):
      `/api/embed` rejects every explicit EmbeddingGemma dimension other than
      native 768, including raw/unprompted 384 and naive 512 truncation; MRL
      remains a separate derivation from persisted `semantic_768`. Focused
      route + representation-contract suites pass 19/19. The legacy
      `backfill-content-embedding-384.mjs` writer is now retired: `--apply` and
      `--resume` fail before DB connection, its 384-D UPDATE was removed, and
      its policy tests pass 2/2. The legacy
      `atlas-qdrant-projection-worker.mjs` also fails before environment/DB/
      queue setup because it has no verified `semantic_768` source; startup
      policy test passes. This does not close the task by itself; the remaining
      production writer/caller census and live persistence proof are still
      required. Static caller-role census (2026-10-06; no runtime calls):
      `scripts/atlas/build-mcp-tool-manifest-packets.mjs` uses the existing
      `requestEmbeddingV1` adapter and records its explicit unprompted input
      recipe; `sveltekit-frontend/src/mcp/server.ts` independently calls
      Ollama `/api/embed` for the `knowledge_base` Qdrant collection and is not
      proven to write canonical codebase vectors; `services/go-retrieval-service`
      normally requires the :8097 service, but can use direct Ollama fallback
      when `EMBEDDING_REQUIRE_GPU=false`; and
      `services/go-index-worker/internal/embedder/ollama.go` directly embeds
      batches that its worker upserts to Qdrant without the strict receipt
      fields in the inspected point contract. Keep those compatibility and
      projection paths distinct; no blanket endpoint rewrite is justified
      until each producer/query role and corpus recipe is classified.
      The existing `scripts/atlas/audit-embedding-direct-endpoints-v1.mjs`
      guard was run against the current tree and its existing baseline:
      5,104 files scanned; 74 `LIVE_DIRECT_CALLER`, 9 `LIVE_WRAPPER`, 10
      route-reachable noncallers, 18 dormant, 6 transport owners, and 4
      diagnostics. `--check` passes with zero new bypasses and four files
      resolved since baseline. This is a no-new-debt ratchet, not convergence
      proof: its baseline tolerates the known direct-call population. Receipt:
      `docs/reports/embedding-direct-endpoint-census-v1-20261006.json`.
      **Go Retrieval fail-closed convergence hardening (2026-10-06):** its
      query embedding path now rejects blank/whitespace input, calls only the
      configured Go embedding service, and propagates that service's failure;
      direct Ollama fallback and the recipe-insensitive `rembed:` Redis vector
      cache were removed from this path. Handler metadata reports direct
      Ollama fallback disabled. Three new tests cover empty input, service
      failure without alternate execution, and validated configured-service
      vectors; `go test -count=1 ./...` passes in `services/go-retrieval-service`.
      This removes one executor bypass but does not qualify the remaining
      legacy `/embed` response with `/embed/v2` receipt lineage, establish
      active caller/runtime behavior, or close PF4B-EMBED-01.
- [ ] PF4B-EMBED-02 — freeze representation identity on new canonical
      embedding rows: producer/model identity, `representation_id=semantic_768`,
      exact `representation_revision` and model-artifact revision, dimension
      768, and source/pass revisions plus `input_hash`. Runtime aliases such as
      `embeddinggemma:latest` alone do not identify an immutable artifact.
- [ ] PF4B-EMBED-03 — if compact MRL projections are admitted, derive only
      512/256/128-D prefixes from the exact persisted `semantic_768` vector,
      then L2-renormalize. Record parent representation/revision/checksum,
      derivation method/revision, dimension, and child checksum. These are
      derived projections, never aliases or substitutes for `semantic_768`.
- [ ] PF4B-EMBED-04 — keep `latent_*` under a separate learned-projection
      contract with its own producer/parameter revision and checksums. Never
      label learned latent vectors as EmbeddingGemma or MRL.
- [ ] PF4B-EMBED-05 — complete a producer/consumer census of every remaining
      384-dimensional surface before changing schemas or dimensions. Classify
      each as EmbeddingGemma truncation/projection, another model's native
      vector, cross-encoder/token limit, learned latent, historical schema, or
      UNKNOWN; record producer, consumer, storage/index, runtime reachability,
      representation identity, and write capability. Latest source audit
      (2026-10-04, not a live data census): the Atlas `codebase_chunks_384*`
      contracts are historical direct-slice EmbeddingGemma projections, not
      MRL; `populate-packet-vector-bundles.mjs` slices `semantic_768` to 384
      and requests `embeddinggemma:latest` before writing 384-D bundles;
      `phase108d-embeddings-backfill-full.mts` creates a 384-D stride-sampled
      alias; and `rebuild-gemma4-summaries-384.mjs` retains an explicit legacy
      write opt-in. These three write paths are now blocked before database or
      Qdrant work; their replacement with a schema-compatible, revision-bound
      768-D producer remains open. Separately,
      `semantic_embedding_cache_v2` declares halfvec(768), while the older
      `knowledge_graph` Qdrant sync declares 384 and its actual model/producer
      binding is UNKNOWN. Do not infer that it is MiniLM/MS MARCO or rewrite
      it without producer and consumer proof. Historical migrations and
      unrelated legal/domain vectors are not automatically EmbeddingGemma.
      Model clarification: repository references to
      `cross-encoder/ms-marco-MiniLM-L-6-v2` identify a sequence-classifier
      reranker, and its `max-length=384` is a token count, not vector width.
      Historical migrations explicitly name `nomic-embed-text` for some
      384-D domain vectors; these are separate legacy/model-specific surfaces,
      not EmbeddingGemma. Static source search found no caller for the old
      `qdrant-sync.ts::startSyncWorker` path; treat that path as a dormant
      candidate pending dynamic/runtime confirmation, not as a proven live
      MiniLM semantic-search owner.
      Focused writer guard passes 4/4; direct `--apply`/entry-point smoke for
      the three retired scripts exits 2 with the intended disabled reason.
      No database or Qdrant request was made. This is source/guard proof only;
      it neither migrates existing 384-D rows nor proves the full writer census.
      **Read-only recipe sample (2026-10-04):** persisted an 8,003-byte,
      `canonicalAuthority=false` receipt at
      `docs/reports/embedding-recipe-census-v1-20261004-n100.json` (100 rows
      per deterministic stratum; no database writes). Populations were 739
      rows with both columns, 54,430 `content_embedding`-only, 219,259
      `content_embedding_768`-only, and 52,364 tagged with the task-prefix-v1
      model tag. In the samples, `content_embedding` was mixed: the both-column
      cohort yielded 24 path-prefixed, 52 trimmed path-prefixed, 21 raw, and 3
      unknown; the content-only cohort yielded 27 path-prefixed, 66 trimmed
      path-prefixed, 6 raw, and 1 unknown. The 768-only cohort matched raw in
      all 100 sampled vectors; the both-column cohort's 100 `content_embedding_768`
      samples were all UNKNOWN, and only 2 tagged-cohort 768-column vectors
      were present (both UNKNOWN). Row tags also varied across strata. Treat
      these as sample observations, not corpus-wide recipe or artifact proof:
      the mixed recipes and UNKNOWN rows keep EMB-RECIPE-CLASSIFY and runtime
      artifact binding open. Do not bulk-migrate, relabel, or promote from this
      sample. Additional fail-closed policy tests cover legacy Qdrant collection
      creation and restore apply (2/2); no database/Qdrant writes occurred.
- [ ] PF4B-EMBED-06 — migrate or retire every confirmed EmbeddingGemma-backed
      semantic writer to native 768-D `semantic_768`; prohibit slicing,
      stride-sampling, or relabeling 384-D output as EmbeddingGemma/MRL.
      Persist only the exact model/representation revision and recipe-qualified
      768 vector. Cover the packet-vector-bundle, phase108d backfill, and
      summary-rebuild paths found by PF4B-EMBED-05. The 768 API dimension guard
      and the existing disabled legacy writers are partial protections, not
      proof that every writer is migrated or that persisted rows are valid.
- [ ] PF4B-EMBED-07 — prove the canonical semantic cache → search → Qdrant
      path uses the same EmbeddingGemma `semantic_768` representation and
      revision. Cache identity must include model artifact, representation,
      input/recipe policy, and normalized input checksum; Qdrant remains a
      rebuildable projection of the PostgreSQL-owned vector/identity. Keep
      `codebase_chunks_384*` out of canonical nomination/fusion. Audit the
      separate 384-D `knowledge_graph` sync and text-hash-only legacy cache
      callers; no dimension-only alias or cross-model cache reuse is allowed.
      Partial runtime proof (2026-10-04): `cache/embedding-cache.ts` now
      includes the model and `semantic_768` role in its exact Redis key,
      validates cached vectors and fresh outputs with the shared 768-D
      validator, and evicts/recomputes legacy 384-D values. `knowledge-cache.ts`
      retains model-qualified keys, now evicts invalid EmbeddingGemma cache
      values and refuses new non-768 EmbeddingGemma writes while preserving
      distinct non-EmbeddingGemma dimensions. Focused mocked-Redis tests pass
      6/6 across both cache owners. These Redis caches still lack model-artifact,
      tokenizer, and input-policy revisions and are not the revision-qualified
      `semantic_embedding_cache_v2` owner; cache/search/Qdrant parity remains
      open.
      **Caller convergence slice 2026-10-04:** `/api/retrieval/dual-lane` now
      uses the shared provider executor for Ollama `embeddinggemma:latest`,
      retaining its prior `OLLAMA_HOST || OLLAMA_BASE_URL` precedence,
      30-second timeout, and `unprompted_legacy` query recipe; its existing
      `semantic_768` validator and `codebase_chunks_768` Qdrant named-vector
      queries remain in place. The route no longer owns a direct Ollama
      embedding transport. Focused route-adapter and provider-executor tests
      pass 16/16. The read-only direct-endpoint guard passes with 75 live direct
      callers, 3 resolved since baseline, and 0 new bypasses. This closes one
      caller only; it does not prove corpus/query recipe parity or full
      cache/search/Qdrant convergence.
      **Strict retrieval result provenance (2026-10-06):**
      `embedSemantic768Canonical()` now returns the exact raw-input checksum,
      normalized float32 output checksum, admitted token count, and configured
      model-artifact/tokenizer/input-policy revisions through
      `embedQueryForLane()` as `semantic768ExecutionEvidence`. The result keeps
      `representationRevision=null` and explicitly reports
      `REPRESENTATION_REVISION_UNQUALIFIED`; configured revisions are not
      represented as independent runtime artifact readback. No input prefix,
      executor, cache, or persistence behavior changed. Focused canonical,
      lane, and execution-adapter tests pass 16/16; `npx tsgo --noEmit --pretty
      false` passes. The live endpoint and runtime receipt were not exercised.
      A fresh read-only endpoint census finds 74 `LIVE_DIRECT_CALLER`, 9
      `LIVE_WRAPPER`, 10 route-reachable non-callers, 18 dormant callers, and
      6 transport owners across 5,104 source files; the guard passes with zero
      new bypasses and four callers resolved since its baseline. These are
      mixed-domain embedding callers, not 74 proven canonical semantic
      retrieval callers. Full role/recipe migration and model/runtime
      readback remain open; do not mark caller convergence complete.
      **Cache-owner correction and live-path finding (2026-10-06):**
      The previous note incorrectly called `lib/server/cache/embedding-cache.ts`
      a production caller. Repository import search found only its spec; the
      production root adapter `lib/server/embedding-cache.ts` re-exports
      `cache/embedding-cache-unified.ts`. That actual shared cache keys by
      model + text checksum, stores bare binary vectors, and lazily reads legacy
      keys then writes a new key and deletes the legacy key. These formats do
      not bind representation, model artifact, tokenizer, or input-policy
      revisions. The separate `semantic-embedding-cache-key-v2.ts` contract
      requires those revisions but also requires a non-null
      `representationRevision`, which the strict query embedder explicitly
      cannot prove yet. Therefore cache values and lazy-rehashed legacy values
      remain `CACHE_IDENTITY_UNQUALIFIED` for canonical retrieval until the
      producer/caller contract is reconciled. Do not clear, rewrite, or
      mass-rebuild Redis entries in this gate. The earlier `cache/embedding-cache.ts`
      claim is superseded; no production reachability for that module was found.
      Confirmed consumers include `rg-atlas/embed.ts`, which caches arbitrary
      inputs (including snippets and paths) through the shared cache service,
      and `batch-embedder.ts`, which reads/writes the unified cache. The
      `rg-atlas` path’s caller set includes query text, snippets, and file paths;
      it therefore needs explicit role/recipe partitioning before sharing
      vectors with canonical document/query semantic retrieval. The parallel
      PostgreSQL `embedding_cache` owner is also legacy: it reads by MD5
      `text_hash` without filtering its stored `model`, writes one row per
      text hash, and stores no representation/model-artifact/tokenizer/input-
      policy revisions. `embedText()` reaches this L4 cache, so it can return a
      dimension-valid but recipe/model-unqualified row. By contrast,
      `semantic_embedding_cache_v2` and its exact-key read/write functions
      declare the needed revision fields but repository search found no
      production caller; its required `representationRevision` cannot yet be
      supplied by the strict query path. This is an owner-convergence gap, not
      a reason to route around the existing cache owners. No DB/Redis read or
      write was performed for this source audit.
      **Caller-role census (source-level, incomplete):** canonical retrieval
      `embedQueryForLane(..., 'dense_768')` uses the strict query embedder when
      strict mode is enabled and does not consult these legacy caches. The
      separate `embedText()` facade is used by ACE materialization/context,
      media chunk ingestion, indexing and API routes; it may share L3/L4 caches
      across those different roles. Do not migrate all 74 endpoint-census
      callers as one semantic cohort. Next, split callers by role and producer,
      then decide which subset can use the strict query/document contract and
      which must remain separate. This source census does not prove which
      routes are live in the deployed runtime. A high-risk concrete path is
      `ace/ace-materializer.ts`: it embeds `featureLabel + summary` with
      `embedText()` and, outside dry-run, upserts that vector to Qdrant with a
      timestamp-derived point ID. The path currently carries no
      role-appropriate representation receipt into the projection write.
      `ace-materializer.spec.ts` tests only vector shape/finite/non-zero checks;
      it does not exercise materialization, provenance gating, or Qdrant write
      suppression. Treat this as an unqualified projection producer, not
      proof of canonical semantic parity; do not run it or change its write
      behavior until the source/query recipe and a strict producer receipt are
      established. Query consumers including `api/evidence/search` and
      `api/knowledge/stream` also use `embedText()` before dense search, so
      their query/document recipe pairing must be verified independently.
      Existing `embedding/semantic-packet-writer.ts` is a PostgreSQL
      `atlas_packets` owner, not the ACE Qdrant projection adapter. Its
      historical-compatible entrypoint can omit source revision and defaults
      representation revision through `semantic-lineage.ts` to integer `0`;
      the admitted entrypoint proves source/workspace binding but delegates to
      that same lineage construction. Do not treat it as evidence that the ACE
      Qdrant vector has a strict producer/model/recipe receipt. Focused tests
      pass (ACE materializer 1/1; semantic packet writer 10/10), but the
      materializer test only checks shape and the writer tests use a mocked
      database; no live DB/Qdrant behavior is established.
      Additional source-path finding: `materializePacket()` selects the full
      `atlas_packets` row, which already has `embedding`, `source_revision`,
      `representation_revision`, `source_representation_id`,
      `source_dimension`, `encoder_revision`, and `embedding_digest`, but it
      ignores these fields and re-embeds `featureLabel + summary`. Its envelope
      input also omits `representation_revision`; the envelope builder only
      copies the field when supplied. Do not assume the stored vector is
      qualified, but reconcile/read back its metadata before recomputing.
      `workspace_revision` on this table is an integer cache epoch, not the
      authoritative SHA-256 workspace revision, so it cannot substitute for
      the separate workspace-source binding.
      **Fresh recipe sample (2026-10-06):** reran
      `audit-embedding-recipe-census-v1.mjs --per-stratum=100` to a temporary
      receipt, then preserved it as
      `docs/reports/embedding-recipe-census-v1-20261006.json`, leaving the
      existing tracked report untouched. The 219,259-row
      `content_embedding_768_only` cohort sampled 100/100 as raw
      `embeddinggemma:latest` under the audit's 0.995 cosine threshold. This
      supports raw input only for that sampled cohort, not every row or the
      active query runtime. The 739-row both-columns cohort was mixed on
      `content_embedding` (24 title+path, 52 trimmed-title+path, 21 raw, 3
      unknown) and 100/100 unknown on `content_embedding_768`; the tagged
      prefix cohort still had 2/100 unknown in that column. Keep overlap and
      tagged cohorts unqualified; do not make a corpus-wide recipe claim.
      **Embedding-role census:** the public `embedText()` remains a role-free
      entrypoint used across query, document-ingest, summary, image-caption,
      clustering, and other analysis paths. `embedTextAs()` adds task-prefix
      formatting but still delegates into that legacy cache/executor chain;
      formatting a live query alone is explicitly unsafe while persisted
      document recipe parity is unknown. The separate `embedQueryForLane()` /
      `embedSemantic768Canonical()` path is the strict query candidate, but its
      representation revision remains unqualified. Keep role-specific
      callers separate until input recipe, cache namespace, producer receipt,
      and document/query parity are proven; do not globally rewrite `embedText()`.
      **Bounded source-verified caller/role matrix (2026-10-06; no calls run):**
      - Query retrieval: `embedQueryForLane(..., 'dense_768')` delegates to
        `embedSemantic768Canonical()` only when strict mode is enabled; the
        configured `:8081/v1/embeddings` runtime is unavailable and the result
        still carries `representationRevision=null`. Non-strict compatibility
        remains a separate Ollama path.
      - Document indexing projection: `services/go-index-worker` embeds chunk
        text via direct Ollama `/api/embed`, then upserts vectors to the job's
        Qdrant collection. Its inspected point contract carries source/chunk
        fields but not the strict model/recipe/representation receipt; treat as
        a projection writer, not the canonical semantic owner.
      - Knowledge-base ingestion: `sveltekit-frontend/src/mcp/server.ts`
        embeds web-page chunks via `/api/embed` and writes to Qdrant
        `knowledge_base`; this corpus is distinct from canonical code chunks.
      - MCP page-index tool: the live source branch for `rag:index_page` in
        `sveltekit-frontend/src/mcp/server.ts` fetches and chunks a URL, calls
        Ollama `/api/embed` directly, and upserts UUID-keyed points into
        `knowledge_base`. Classify this as `WEB_ACQUISITION_DOCUMENT_EMBED` /
        `KNOWLEDGE_BASE_PROJECTION_WRITER`, not the codebase document producer;
        it is a write-capable MCP tool and was not invoked during this audit.
      - Startup answer-cache warmup: `warmupLLMCache()` in
        `sveltekit-frontend/src/hooks.server.ts` directly calls Ollama's legacy
        `/api/embeddings` for five fixed legal queries and passes vectors to
        `storeCachedResponse()`. Classify it as
        `ANSWER_CACHE_WARMUP_QUERY_EMBED`, not canonical `semantic_768`
        retrieval. It is conditional on Redis/service readiness and
        `SKIP_BOOT_WARMUP`; no boot hook or cache write was run. Its legacy API,
        mutable model label, and absence of a per-call representation receipt
        keep this cache population out of canonical semantic reuse until
        independently qualified.
      - ACE packet summary projection: `ace/ace-materializer.ts` embeds
        `featureLabel + summary` through role-free `embedText()` and can
        upsert to Qdrant with a timestamp-derived point ID; no role-specific
        receipt is carried. Keep its write path held.
      - Go Retrieval query executor: source now calls the configured Go
        embedding service `/embed/v2` and has no direct Ollama fallback, but
        strict receipt/runtime availability is not proven by the source change.
      - Legacy ACE query path: `api/sse/chat/+server.ts` calls
        `ace/query-router.ts::routeQuery()` when its Parent-Atlas hint regex
        matches. That router defaults to `CANONICAL_SOURCE_COLLECTION`
        (`codebase_chunks_768`), calls its local `embedQuery()` helper using
        `getOllamaEmbeddingEndpoint()` and the configured EmbeddingGemma model,
        and passes the resulting bare vector to Qdrant without a per-call
        representation receipt. This is a statically reachable codebase-query
        path, not proof it ran in the deployed service. Keep it classified as
        a `LEGACY_QUERY_EMBEDDING_COMPATIBILITY_PATH`; do not rewrite it or
        count its vectors as canonical `semantic_768` query/document parity
        until the callsite, endpoint, recipe, cache key, and exact receipt are
        independently qualified.
      - Shared cache API: `embedTextAs()` formats task-prefixed input but
        delegates to the same legacy text-keyed cache/executor chain; current
        key separation is by resulting text bytes, not an independently
        attested model/recipe/representation revision. No cache migration or
        rewrite is justified while the persisted recipes remain mixed/unknown.
      This matrix is static ownership evidence only; it does not prove deployed
      caller reachability or vector parity. Next integration gate is to route
      one explicitly selected document producer through the existing strict
      receipt contract only after its corpus recipe and active runtime binding
      are independently established. Do not migrate all callers together.
- [ ] PF4B-EMBED-08 — keep verified non-EmbeddingGemma model roles distinct.
      The repository identifies `cross-encoder/ms-marco-MiniLM-L-6-v2` as a
      sequence-classification/reranking model; its `--max-length=384` is a
      token limit, not evidence of a 384-D embedding. The NLP sidecar records
      that reranker as skipped/not invoked. Do not convert a reranker to
      EmbeddingGemma or count it as a dense semantic vector lane. If runtime
      evidence confirms the reported MiniLM/MS MARCO 384-D semantic-cache or
      Qdrant search path is a separate dense-vector producer, record its actual
      model/artifact, query and document recipes, dimension, cache key,
      collection/vector name, producer, consumer, and reachability. Keep that
      distinct model role explicitly separate; do not infer it from the number
      384 or silently fold it into the canonical EmbeddingGemma lane. Source
      trace (2026-10-04) found a real separate MiniLM-backed Chroma memory path:
      the `claude-mem` worker initializes `ChromaMcpManager` unless disabled;
      `ChromaSync` sends documents without explicit vectors and searches with
      `query_texts`; the pinned `chroma-mcp` runtime's dependency note identifies
      its shipped `all-MiniLM-L6-v2` embedding model. This is a Chroma memory
      lane, not proof of a MiniLM→Qdrant codebase lane. The exact active model
      artifact and vector dimension still need runtime readback. The separate
      `scripts/INFERENCE_INFRASTRUCTURE.md` inventory says all-MiniLM is active
      but is not itself runtime proof. Reconcile the reported Qdrant/cache path
      independently; do not mistake the MS MARCO cross-encoder token limit for
      this Chroma dense embedding model.
- [ ] PF4B-EMBED-09 — classify remaining 384-D database columns, migrations,
      fixtures, and learned-projection outputs by owner before schema changes.
      Preserve historical data and compatibility where required; do not
      mass-convert all `vector(384)` columns to 768, since dimension alone
      does not establish model, semantic role, or migration safety. Any active
      EmbeddingGemma semantic consumer must instead migrate through an
      independently validated 768-D source and readback. Source-level finding
      (2026-10-04): `sveltekit-frontend/drizzle/manual/feature_records_and_recommendation_events.sql`
      still labels `embedding384` as `content_embedding_384` from EmbeddingGemma,
      calls `embedding768` deprecated, and names `embeddinggemma-384-v1`; this
      contradicts the current canonical policy. Determine whether this manual
      SQL is active, applied, or historical before changing it. The separate
      `latent_384d` schema field is explicitly a latent representation and is
      not an EmbeddingGemma dense vector. Keep model, latent, domain, and legacy
      schema meanings separate.
- [ ] PF4B-EMBED-10 — finish a role-by-role audit of every production 384
      vector/search/cache/Qdrant path and reconcile its owner here before
      changing dimensions. Canonical pass-fabric and semantic query/document
      embedding uses EmbeddingGemma native 768-D `semantic_768`; the canonical
      semantic cache and canonical semantic Qdrant projection must use that
      same model, representation, recipe, and revision-qualified identity.
      Any active EmbeddingGemma writer currently producing or consuming 384-D
      vectors is a migration/retirement blocker, not a second canonical lane.
      Keep these model roles distinct:
      - `sentence-transformers/all-MiniLM-L6-v2` is a separate Chroma memory
        embedding model, not EmbeddingGemma and not proof of a Qdrant producer.
      - `cross-encoder/ms-marco-MiniLM-L-6-v2` is a reranker; its configured
        `max-length=384` is a token limit, not an embedding dimension.
      - Legacy Atlas `codebase_chunks_384*` projections are direct-slice
        EmbeddingGemma migration artifacts, not supported MRL outputs.
      - Other 384-D columns/collections may be distinct-model, domain/legal,
        learned latent, historical, fixture-only, or unknown; identify their
        actual producer and consumer before changing them.
      Specifically trace the reported MiniLM/MS MARCO semantic-cache and
      Qdrant path end to end. Current repository evidence has not bound that
      report to a live Qdrant writer/query, so label it
      `REPORTED_UNVERIFIED`; do not infer vector production from the
      cross-encoder name. If a 384-D model is producing active semantic
      query/document vectors for canonical cache/search, migrate that canonical
      path to EmbeddingGemma native 768-D `semantic_768`, with query/document
      recipe parity, revision-qualified cache identity, and independent
      pgvector/Qdrant readback. Keep any reranker as a separate post-retrieval
      scoring role. For each remaining 384 hit, classify it as
      `EMBEDDINGGEMMA_LEGACY`,
      `DISTINCT_MODEL_VECTOR`, `RERANKER_OR_TOKEN_LIMIT`, `LEARNED_PROJECTION`,
      `HISTORICAL_SCHEMA_OR_DATA`, `FIXTURE_OR_EXAMPLE`, or `UNKNOWN`; record
      actual model/artifact, input recipe, vector-vs-token meaning, producer,
      consumer, runtime reachability, storage/index, and write capability.
      Preserve distinct latent, legal/domain, historical, and fixture roles
      under their own contracts. Acceptance: no production 384 hit is silently
      treated as canonical EmbeddingGemma; all unresolved runtime roles remain
      explicitly `UNKNOWN` and block promotion. No bulk rewrite, relabel,
      Qdrant restore, or database migration is authorized by this census task.
      Narrow cleanup (2026-10-04): `search-runtime.ts` contained a private
      `makeProjected384EmbedFn` → `projectEmbedding` → `makeEmbedFn` chain with
      no repository callers. Removed that dead helper chain and its unused
      `DenseEmbedding` import; this prevents that file from retaining an
      unsupported 384-D projection path. This does not prove or change other
      384-D producers/consumers, so PF4B-EMBED-10 remains open. Focused
      `search-runtime.spec.ts` validation passed 17/17 tests; no live retrieval
      or persistence behavior was exercised by that mocked suite.
- [ ] PF4B-EMBED-12 — change the intended Chroma memory-lane model/configuration
      name to canonical EmbeddingGemma `semantic_768` only; defer adapter and
      storage integration. This is the requested name-only step, not proof that
      the bundled Chroma MCP embedder uses EmbeddingGemma: source evidence shows
      `ChromaSync` omits caller-supplied vectors and the pinned dependency
      identifies bundled `all-MiniLM-L6-v2`. Do not relabel existing MiniLM
      vectors or claim runtime/model/dimension changed without independent
      readback. The inspected `ChromaMcpManager` exposes no proven model-name
      option; if a supported name-only setting cannot be established, stop
      without adding a guessed environment variable and continue at
      PF4B-EMBED-12A. Do not silently proceed as canonical. Keep this Chroma
      memory lane distinct from the reported MiniLM/MS MARCO Qdrant path until
      that path has producer/consumer proof. No Chroma writes, collection
      rebuild, backend switch, or service startup is authorized by this naming
      task. Latest runtime check (2026-10-04) found no `claude-mem`/`chroma-mcp`
      process and no listener on port 8000, so active model/dimension readback
      remains unavailable.
- [ ] PF4B-EMBED-12A — later integration fallback only if the PF4B-EMBED-12
      model/configuration-name change cannot make new Chroma requests use the
      canonical EmbeddingGemma `semantic_768` producer. Evaluate caller-supplied
      768-D vectors through the existing adapter boundary or the existing
      PostgreSQL/pgvector memory owner, after feature-parity and replay review.
      This is the follow-up to use if the name-only change gets stuck or proves
      unsupported; leave Chroma non-canonical until resolved. No Chroma write,
      vector relabel, or collection rebuild until bounded parity and independent
      768-D runtime/readback proof pass.
- [ ] EMBED-RUNTIME-READBACK-01 — prove the active `:8097` service reports
      backend reachability, requested model availability/residency, model
      artifact digest, and dimension without issuing an embedding request.
      The Go source now reads Ollama `/api/tags` and `/api/ps` for `/health` and
      `/stats`; the legacy health keys remain, with additive typed readback
      fields. Stats no longer claim the model is loaded or GPU-active by default.
      `go test ./...` in `services/go-embedding-service` passes. **Live
      discrepancy (2026-10-04):** the running `legal-ai-go-embedding` container
      uses `OLLAMA_URL=http://host.docker.internal:11434` and
      `EMBED_MODEL=embeddinggemma:latest`; read-only requests from that same
      container show the exact tag installed with digest
      `85462619ee721b466c5927d109d4cb765861907d5417b9109caebc4e614679f1` and
      `embedding_length=768`, but `/api/ps` returns no resident models. The
      active `:8097/health` and `/stats` still report `model_loaded=true` /
      `is_loaded=true` and `gpu_available=true`, so the running image does not
      match the corrected source behavior. Do not call `/ready` for metadata
      verification: it sends an embedding request. Keep the gate open until an
      authorized service rebuild/restart and independent live `/health`
      readback prove the corrected contract. Tokenizer and per-call input-policy
      bindings remain separate open model-receipt requirements; no embedding
      request or persistence was performed for this census.
      **Fresh metadata-only live recheck (2026-10-06 local):** GET `:8097/health`
      still reports `healthy` and `model_loaded=true`; GET `:8097/stats` reports
      `is_loaded=true`, dimension 768, and `gpu_available=true`. Direct Ollama
      GET `/api/tags` lists `embeddinggemma:latest`, while `/api/ps` returns an
      empty resident-model list. The configured strict `:8081/health` endpoint
      refuses connections. Read-only Docker inspection identifies the running
      `legal-ai-go-embedding` image as
      `sha256:431ddc0acb6fb8252b003fb514727f2fee9dad6b81735a1cf485dc3d98617fd2`,
      started `2026-10-06T23:53:22.2907123Z`, with no source/build revision label.
      Thus the runtime still cannot prove active model residency or bind itself
      to the corrected source; `EMBED-RUNTIME-READBACK-01` remains open. No
      embedding request, service restart, cache operation, or persistence was
      performed.
- [ ] PF4B-EMBED-13 — converge canonical semantic cache/search vectors on
      EmbeddingGemma native 768-D `semantic_768`, including PostgreSQL/pgvector
      and any Qdrant semantic projection. Inventory cache/table/collection and
      vector-key owners, producer and query embedder, consumers, dimensions,
      recipes, revisions, runtime reachability, and readback. The repository
      declares 768-D pgvector surfaces including
      `codebase_chunk_index.content_embedding`,
      `semantic_embedding_cache_v2.embedding` (`halfvec(768)`), and
      `search-analytics` columns; verify the active schema and callers rather
      than creating a parallel store. Source search has not established a
      dedicated embedding LUT table; any claimed lookup table requires exact
      schema and consumer evidence. Keep the reported MiniLM/MS MARCO Qdrant
      path `REPORTED_UNVERIFIED` until its live producer/query chain is traced.
      A confirmed non-EmbeddingGemma 384-D vector used for canonical semantic
      cache/search is a migration blocker and requires a separately authorized
      replacement with recipe-matched 768-D vectors and checksum/readback.
      Preserve reranker, latent, legal/domain, and historical roles without
      relabeling them. Changing a model name is not a vector migration: do not
      claim existing MiniLM/384 vectors are EmbeddingGemma/768. If the provider,
      cache, Chroma MCP, or Qdrant integration blocks the migration, add a
      bounded follow-up task describing the adapter/compatibility gap and keep
      the affected path non-canonical until that task passes. No mass
      re-embedding, schema migration, Qdrant rebuild, or Chroma write is
      authorized by this task.
- [ ] PF4B-SEMANTIC-CACHE-01 — keep app-side semantic L2 fail-closed until
      server-derived request context and cached-answer provenance are available.
      Required admission: similarity >= 0.82; exact EmbeddingGemma model ID
      and artifact revision; `semantic_768` at dimension 768; exact embedding
      recipe and input-policy revisions; exact opaque domain ID plus taxonomy
      ID and taxonomy revision; matching retrieval/task intents; matching
      workspace revision or matching corpus and evidence-manifest revisions;
      independently valid answer-artifact ref/checksum. Current callers do not
      provide that authority. `/api/cache/bifrost/check` now returns MISS
      without an upstream call, and its store route rejects unqualified writes.
      `bifrostChat`'s direct Qdrant global L2 read/write and explicit Bifrost
      semantic-cache key are disabled; disclosed gateway cache hits are rejected.
      `inference-router.ts` no longer issues the 500 ms global-key cache probe;
      it skips semantic reuse without server-owned admission metadata while
      preserving the ordinary Bifrost synthesis fallback.
      Existing exact-match caching is unchanged. Focused Vitest is currently
      stalled/unverified; gateway/plugin behavior and stored-artifact metadata
      support remain unproven. Domain IDs remain opaque here: do not mint a
      competing taxonomy; resolve them through the existing `.okf`/domain
      classification owner when proven. A cache-key partition or similarity
      score alone is not admission. No Qdrant/cache write or Bifrost restart is
      authorized by this task.
- [ ] FANOUT-ALIGNMENT-AUDIT-01 — produce a read-only inventory of lexical,
      semantic, structural, graph, ontology, classification, routing, cache,
      GPU, MCP, SearXNG, and ACE fan-out capabilities using
      `scripts/atlas/audit-fanout-fabric-alignment.mjs`. Report source-reference
      files separately from AST-detected caller sites. Only explicit,
      capability-matched owner declarations may be counted as owner candidates;
      source mentions and signal co-location are not runtime, identity, lineage,
      or revision proof. Keep routing-domain, ontology-domain, and artifact-domain
      taxonomies distinct; treat SearXNG as external acquisition, not an internal
      retrieval vote. No Graphify refresh, service/database request, persistence,
      or canonical-authority claim is authorized by this audit.
- [x] FANOUT-AUDIT-02 — corrected the AST-grep probes to variadic argument
      patterns and persisted `docs/reports/fanout-capability-audit-v2.json`.
      The old `%TEMP%/fanout-capability-audit-v1.json` remains
      `SUPERSEDED_DIAGNOSTIC` (`CALL_PATTERN_ARITY_BUG`), SHA-256
      `f1b7f8419c69d82a5028277e82c9aebd978f3e00e35d2fad2f723b10995306b3`;
      it was not copied or changed. V2 (`AST_GREP_VARIADIC_ARGS_V2`) scanned
      17,327 files and 29 capability families: `routeQuery` 3 call sites,
      `buildRetrievalPlan` 4, `selectMcpToolSubset` 1, `requestAcquisition` 0.
      The selector call is in `src/mcp/server.ts` inside the `tools/list`
      handler (`ACTIVE_CALLER_PROVEN`); `requestAcquisition` remains unresolved
      in the audited source scope. V2 is static inventory only; generic calls
      are not attributed to capabilities, and this does not prove all owners,
      runtime reachability, or revision lineage. Report size is 746,256 bytes;
      embedded semantic checksum is `sha256:0bc6afa50f46ce2f12ff7337b4cb22f15f083cde4676d653e1f7c5a2f1aa581c`;
      raw report-file SHA-256 is `sha256:d38ef2b07629f41c38db617fd65d15c1712369926f8fea9e136f9b421396c884`;
      `writesPerformed=false`.
- [ ] KERNEL-RETRIEVAL-REAL-01 — read-only trace of all six local
      `atlas-task-kernel` tools. Do not patch until each first broken boundary
      is isolated. Current evidence: A, `atlas_expand` maps `target` directly
      to `find_dependencies`. KERNEL-PATCH-01 expanded the lookup across both
      `CodebaseFile.path` and `CodebaseFile.filePath` key families, so the
      earlier `QUERY_KEY_MISMATCH` diagnosis is superseded. The known symbol
      `planGraphifyEdgeReplayV1` is not a file key and now fails explicitly as
      `TARGET_NOT_A_PATH`; its containing file is absent from the live
      projection (`PROJECTION_MISSING_FILE`). `atlas_inspect` returned 0 refs.
      Live read-only replay on 2026-10-04 isolated the file lookup failure:
      Neo4j contained 69,009 `CodebaseFile` nodes (65,342 with `path`, 3,667
      with `filePath`), but the exact replay-planner file matched no node
      (`PROJECTION_MISSING_FILE`). A control query for
      `src/lib/server/ace/context-assembler.ts` matched both key families and
      returned dependencies (bounded at the 500-row cap), proving the read
      query is operational, not that its graph data is current. Its result
      still has `graphRevision=null`, `evidenceRefs=[]`,
      `status=UNRESOLVED`, and `canonicalAuthority=false`. Do not refresh
      Graphify solely to make the missing file appear; graph-snapshot
      admission remains a separate gate.
      Both carry `graphRevision=null`, `evidenceRefs=[]`, and `UNRESOLVED`, so
      a symbol-to-node resolver and admitted graph projection are unproven.
      B, three distinct code/legal/embedding queries returned the same 10
      packet candidates and static local diagnostic packet. This was the
      pre-patch behavior and is superseded by the query-specific live smoke
      below; retain its checksums only as historical evidence, not as the
      current retrieval result. Historical card-set checksum:
      `f001c4a167cf76361e1c5da46c5dc69ec9affde529622ce779f666a06c8888f4`;
      historical card-order checksum:
      `3e1436ed1b9cf716ef489849f124967339de3beca0d4516ffcfaa07fbcdfc631`.
      The static packet was `NON_CANONICAL_DIAGNOSTIC_ONLY`, missing source
      revision, and must not be confused with live retrieval. Historical
      query SHA-256 values, in code/legal/embedding order:
      `e25b2ad6ba592d970a2e9ef4cfcef7ea32a949402e74842e6d11d33c961e5ea5`,
      `89a31df12e57e0e27ac110c9356ed61699464f1e3825fc229004c21ffe92b704`,
      `68d47d34c88370a9dd5a303c663debbc90e8520db51df4a8f6d396388b305f5f`.
      **Current live read-only smoke (2026-10-04; KERNEL-PATCH-03):**
      `atlas_context` now calls TRACE `atlas.query`, binds candidate paths via
      `atlas.packet_search`, and uses the static packet only as an explicitly
      labelled fallback. A live EmbeddingGemma/`semantic_768` query returned
      three query-specific candidates (`TRACE_MCP_LIVE`,
      `LIVE_TRACE_RANKED_SEARCH`); it did not establish admission. All three
      candidates lacked packet identity and source revision, were marked
      `identityBound=false`, `proofUsable=false`, and
      `UNADMITTED_RETRIEVAL_CANDIDATES`. Exact `atlas.packet_search` lookups
      for the three returned source refs yielded no packet keys, with no RPC
      error, so the missing identity is not explained by a failed lookup.
      Candidate refs were
      `src/lib/server/atlas/features/candidate-feature-snapshot-v1.spec.ts`,
      `src/lib/server/vector/embeddinggemma-contracts.ts`, and
      `src/lib/server/embedding/semantic-lineage.ts`. The API currently
      constructs `promptPacket` text from these unadmitted candidate summaries;
      downstream model consumption is not proven. Keep the MCP/context-to-LLM
      admission gate open and do not treat query-specific ranking as evidence
      admission. No writes were performed.
      **KERNEL-REAL-02 owner reconciliation (2026-10-04):** the selected
      patch owner is `SearchRuntime` (the unified fusion runtime);
      `atlas.packet_dense_search` is an executor, not a second fusion owner;
      the static reconciliation packet remains diagnostic. The current
      `atlas.query` alias still dispatches to `handleTraceSearch`/`traceRerank`,
      so this owner decision is not yet wired into the kernel. A repository
      caller census also finds `runSemanticSearchWorkflow` invoked by the
      search TRPC router and `/api/retrieval/search-unified` handlers. Treat it
      as PATCH_EXCLUDED / RUNTIME_USE_UNVERIFIED, not globally dormant, until
      route/runtime evidence resolves the apparent discrepancy.
      `SearchRuntime` has a `readOnly` option guarding promotion-outbox,
      recommendation exposure, and policy-training writes. The transitive
      source audit found one additional write surface: the canonical reranker
      defaults to Redis cache reads/writes and deletes malformed entries.
      `SearchRuntime` now passes `cachePolicy='disabled'` in read-only mode,
      covering those cache paths too. A second audit found shadow XGBoost
      evaluation appends Redis Stream receipts; read-only calls now suppress
      that receipt while preserving the served baseline. Regression checks
      cover both policies; the SearchRuntime and canonical-reranker suites
      pass 33/33. This is focused/injected proof, not a live production
      zero-write proof across every transitive adapter. `runSemanticSearchWorkflow` also has
      source-level TRPC and API route callers, so retain
      `PATCH_EXCLUDED / RUNTIME_USE_UNVERIFIED` rather than declaring it globally
      dormant. KERNEL-REAL-02 remains open: prove the production adapter chain,
      candidate identity and revision fields, and zero writes before replacing
      the interim TRACE path.
      **Downstream admission guard (2026-10-04):**
      `scripts/atlas/agentic-recommendation-workflow.mjs` now withholds ACE
      packets/cards/signals unless the context status is `ADMITTED`; raw L4
      reranker summaries and raw ACE cards are no longer forwarded into model
      synthesis/recommendation inputs. Its focused fail-closed test and Node
      syntax check pass. This proves only this checked-in consumer boundary;
      it does not prove the external context builder or every MCP consumer
      avoids constructing/consuming unadmitted text. Keep
      KERNEL-CONTEXT-ADMISSION-01 held pending canonical revision evidence and
      final-consumer readback.
      No runtime orchestrator call was made in this audit.
      C, `atlas_research.maxRounds` is
      advertised and echoed in the envelope but dropped before the internal
      `build_agentic_rag_context` call. D, the MCP facade dispatches context and
      research through the live query path when available, with labelled
      static fallback; inspect/expand use read-only Neo4j projection queries,
      verify uses `classify_intent`, and validate-plan uses
      `build_recommendation`. The owner choice above is a planned correction;
      the present MCP/kernel path still does not call SearchRuntime or establish
      a Go Retrieval fusion owner. No KAG write was run.
      Focused MCP/kernel tests pass 41/41 on the current worktree; this is
      hermetic contract evidence, not live identity or model-injection proof.
- [ ] KERNEL-GRAPH-DEPENDENCY-MIGRATION-01 — replace the `atlas_expand` /
      `find_dependencies` Neo4j lookup only after a source-qualified structural
      graph containing `IMPORTS`/`CALLS` edges is admitted. 2026-11-22 boundary
      trace: the current derived graph manifest is revisioned but explicitly
      `NON_PRODUCTION_DERIVED_ARTIFACT` (`graphRevision=sha256:5fdebed5…`;
      `workspaceRevision=sha256:55edaaad…`; 2,545 nodes / 1,334 edges), and a
      Parquet read found all 1,334 edges are `DEFINES`. Its referenced producer
      plan selected zero sources and is `CURRENT_STRUCTURAL_EDGE_PLAN_INCOMPLETE`.
      The referenced `current-source-graphify-batch-plan-v1.json` is dated
      2026-09-17, `CURRENT_GRAPHIFY_BATCH_PLAN_BLOCKED_REVIEW`, has
      `sourceBytesRevalidated=false` and `promotionAllowed=false`; its five
      selected rows contain zero `CURRENT_GRAPHIFY_EXACT` classifications.
      The edge plan's workspace revision also differs from the graph manifest.
      Reconcile and revalidate the source cohort before rerunning the producer;
      do not point it at an arbitrary current workspace snapshot. It therefore
      cannot answer direct dependencies. Keep exact dependency
      traversal on bounded NetworkX BFS over admitted typed dependency edges;
      PageRank may only rank already-resolved candidates and must not create
      dependency edges, identity, or evidence. cuGraph/CUDA is an optional,
      receipt-backed ranking executor after CPU parity and resource admission;
      it is not the graph source or a substitute for BFS. Require exact source
      and workspace revisions, ordinal-map checksum, graph revision, bounded
      result count, evidence refs, stale-input rejection, and no-write proof.
      Trace of the six task-kernel facade mappings is complete at source level:
      `atlas_context` → live TRACE search/packet binding (unadmitted candidates);
      `atlas_inspect` → packet identity lookup, with Neo4j still used for name
      search; `atlas_expand` → revision-bound Atlas graph resolver through
      `find_dependencies` (no Neo4j fallback); `atlas_verify` → local
      `classify_intent`; `atlas_validate_plan` → retrieval-backed
      `build_recommendation` (not authorization); `atlas_research` → one context
      round (`maxRounds` is echoed, not applied). This source trace does not
      prove all six live transports. 2026-11-22 implementation update: the MCP
      `find_dependencies` path now resolves an exact local byte hash against
      `atlas_workspace_source_bindings` and `codebase_chunk_index`, then invokes
      a read-only graph-artifact adapter. The adapter validates graph manifest,
      ordinal-map checksum, source-plan checksum, graph/source/workspace
      revisions, typed edge evidence, and uses NetworkX depth-1 BFS; NetworkX
      PageRank only orders returned neighbors. It does not fall back to Neo4j,
      write stores, or run CUDA. Focused MCP contract and graph-kernel tests
      pass. The checked-in structural edge plan remains incomplete (0 selected
      sources; its workspace revision differs from the graph artifact), so a
      real lookup is still expected to return `SOURCE_GRAPH_PLAN_INCOMPLETE_OR_MISMATCHED`.
      The database resolver, complete source-plan producer, current admitted
      IMPORTS/CALLS edges, live MCP invocation, and CUDA parity/resource receipt
      remain unproven. Follow-up 2026-11-22: the existing read-only source batch
      planner now compares bounded selected local bytes against sourceRevision,
      contentDigest, and byteLength; mismatch or unreadable files keep its plan
      blocked with `SOURCE_BYTES_REVALIDATION_REQUIRED`. This helper has focused
      unit coverage, but the DB comparison was not rerun because the available
      admission/preflight is historical and requires exact operator approval to
      refresh. Keep this task and KERNEL-RETRIEVAL-REAL-01 open; do not mark the
      migration complete from fixture tests alone.
      Live MCP read-only probe 2026-11-22 adds a separate runtime blocker:
      `mcp__atlas_tools__find_dependencies({target:"src/lib/server/atlas/tensors/tensor-handle-4x4x6-v1.ts"})`
      still returned `authority=neo4j_projection`, `failure=PROJECTION_MISSING_FILE`,
      `graphRevision=null`, and no matched nodes. The connected `trace_database`
      lookup for `feature_file_edges`, `atlas_graph_edges_v2`, and
      `graphify_current_source_membership_v1` returned zero traces; that tool is
      code mapping discovery, not a PostgreSQL schema/row audit. Therefore the
      new workspace implementation is not yet proven loaded by the active MCP
      runtime, and the user-provided PostgreSQL counts remain unverified in this
      run. Before claiming migration, refresh/rebind the active MCP server under
      its approved lifecycle, then run a read-only PostgreSQL schema/sample audit
      for `feature_file_edges`, CPG, and source-membership tables. Do not select
      all `atlas_graph_edges_v2` rows: the reported snapshots are superseded and
      their edge classes are not imports/calls.
      Follow-up 2026-11-22: added the MCP `inspect_postgres_backend` read-only
      tool. Its Zod 4 request schema is published as JSON Schema Draft 7 for
      the existing Ajv validator; the result is also Zod-validated. A local
      stdio invocation reached `legal_ai_db` on PostgreSQL 18 in a confirmed
      read-only transaction and found `atlas_workspace_source_bindings`,
      `codebase_chunk_index`, and the three graph-v2 tables. It reports the
      actual dependency path precisely: PostgreSQL source identity, local
      revision-qualified graph artifact, NetworkX CPU traversal/ranking;
      Neo4j and Valkey are explicitly not queried. Zero writes were performed.
      This proves the local MCP process can reach PostgreSQL, not that the
      connected desktop MCP server has been reloaded or that the graph artifact
      is currently admitted. `trace_database` still uses Neo4j for its
      `USES_DB` code-mapping query; no equivalent admitted PostgreSQL relation
      was established here. Keep KERNEL-GRAPH-DEPENDENCY-MIGRATION-01 open.
      Follow-up live PostgreSQL 18.4 read-only probe: `feature_file_edges`
      has 95,995 rows but no predicate column and no candidate row for the
      TensorHandle target; `cpg_edges` and `phase89_import_edges` each have 0
      rows; `graphify_current_source_membership_v1` has 30,318 rows. Both
      `atlas_graph_snapshots_v2` rows are `SUPERSEDED`; graph-v2 edges remain
      `CONTAINS`, `MATERIALIZES`, and `DERIVED_FROM`. Thus PostgreSQL is live,
      but its inspected relations do not yet provide current IMPORTS/CALLS
      edges for this lookup. The connected MCP still returned the Neo4j result
      after the local code update. Do not switch dependency traversal to these
      tables or claim the connected MCP has adopted the local tool until a
      current source-qualified edge snapshot and approved server reload exist.
      Follow-up: added `scripts/atlas/audit-graph-sources-readonly-v1.mjs` as a
      bounded operator-run discovery tool. It confirms PostgreSQL read-only
      transaction mode before introspection, uses statement/lock timeouts,
      queries only allowlisted public tables and safe identity/provenance sample
      columns, and emits basename matches explicitly as candidates rather than
      exact identity. Mocked safety/argument tests pass 4/4. Live read-only
      audit (2026-11-22) confirmed PostgreSQL 18.4 and found no target basename
      candidates in `code_features`, graph-v2 nodes, Graphify membership/files,
      or `codebase_chunk_index`; both graph-v2 snapshots remain superseded with
      null graph/source/workspace revisions. The 6,558 `code_feature_edges`
      rows include 110 `DEPENDS_ON`; aggregate readback shows exactly 11
      distinct source/target IDs, uniform confidence 0.10000000149011612, and
      zero non-null `evidence_ref` values. This matches the `--complete-graph`
      branch of `sveltekit-frontend/scripts/atlas/populate-code-feature-edges.mjs`,
      which emits bidirectional all-pairs edges at `1/(n-1)` and stores no
      source or workspace revision. These are synthetic topology, not admitted
      dependency edges.
      `phase89_import_edges`, `cpg_edges`, and `atlas_typed_edges` are empty.
      The audit now includes `code_feature_edges.relation` and endpoint IDs;
      focused tests pass 4/4. No graph was promoted and no database writes
      occurred. Keep the migration task open.
      Follow-up read-only `trace_database` latency check (2026-11-22): the
      existing FTS GIN index is used, but PostgreSQL planned a sequential scan
      of about 93,500 `atlas_workspace_source_bindings` rows because the
      source-binding join used three `OR` predicates. A candidate `JOIN
      LATERAL` with three indexed equality branches reduced estimated total
      cost from 11,641.88 to 1,408.35. On PostgreSQL 18.4 read-only, the old
      and candidate queries returned identical 107-row results (same SHA-256);
      the paired read-only comparison completed in about 17 seconds overall,
      while a separately timed candidate returned 107 rows in 34.39 ms under
      a 5-second timeout. The local MCP SQL now uses
      the indexed branch form and its focused contract test passes. This does
      not reload the connected desktop MCP facade, fix missing source index
      identity, or supply a current dependency graph; those remain open.
      Follow-up on the four `localSourceBytesMismatch` records: their current
      on-disk files still match the planner report's recorded local byte length
      and SHA-256 exactly. The differing fields are the existing workspace
      source binding's `sourceRevision`, `contentDigest`, and `byteLength`, not
      a change since the report was generated. All four are under `.claude/`;
      one is `settings.local.json`. No file contents were read into output or
      changed. This is stale/conflicting binding metadata, not a safe local
      repair. Do not rebind these files or refresh Graphify from them without
      an approved current workspace snapshot and source-inclusion policy.
- [ ] KERNEL-CONTEXT-ADMISSION-01 — held until real query-specific,
      canonical, revision-qualified evidence is returned and independently
      read back. Also withhold unadmitted candidate summaries from any
      `promptPacket`/model-facing context; the current live builder labels
      them unadmitted but still assembles their text into `promptPacket`.
      Prove the final consumer receives only the admitted, canonicalized
      context result; retrieval-specific ranking alone is insufficient.
- [ ] KAG-DAG-CALLER-TRACE-01 — HELD. Do not run the KAG DAG live-write trace
      or manufacture KAG rows until KERNEL-RETRIEVAL-REAL-01 proves that the
      active production kernel path needs KAG execution receipts.

**Frozen near-term order:** P0 BIFROST-L2-ADMISSION remains with its in-flight
owner; P1 TOKEN-BUDGET-01's six-kernel-schema (445 token) and TRACE-schema
(33,106 token) measurements are prior reported evidence, not a retrieval pass;
P2 FANOUT-AUDIT-02 is complete; P3 KERNEL-RETRIEVAL-REAL-01 remains open for
independent graph-node/readback resolution. KERNEL-REAL-02 is the next
read-only gate before orchestrator wiring; keep the five-flag proof and
model-facing admission open. Only after P3: CONTEXT-DEPTH-
ALIGNMENT-01, CONTEXT-BUDGET-01, bounded `atlas_expand`/`atlas_inspect`
argument alignment, CONTINUATION-01, DOMAIN-TAXONOMY-AUDIT-01 / DOMAIN-01 /
FEATURE-01..04, ROUTER-02 / TOOL-LUT-01 / MCP-ROUTE-01, then ACE-ROUTE-01 with
real result-token measurements. Keep KAG DDL/live write, Graphify edge
projection, a new evidence-depth enum, numeric relation codes, cluster-to-
domain mapping, SearXNG direct evidence, and Go Retrieval fusion ownership
held.
- [ ] PF4B-EMBED-11 — reconcile stale 384-D authority statements in active
      schemas, manual SQL, documentation, fixtures, and generation templates.
      Canonical policy is EmbeddingGemma native 768-D `semantic_768`; any
      384-D EmbeddingGemma wording must be marked legacy/retired, while genuine
      MiniLM reranking, other-model vectors, and learned latents retain their
      own role. First establish whether each SQL artifact was applied and who
      consumes it. Correct active guidance and tests; do not rewrite an
      already-applied historical migration or change a persisted column
      without a separately authorized migration and readback. Acceptance: no
      active contract describes 384-D EmbeddingGemma as canonical, and every
      historical statement is explicitly identified as historical or
      migration-only. No migration or vector rewrite is authorized by this
      documentation reconciliation task.
- [ ] PF4B-QUEUE-01 — do not treat the current
      `${packet_key}:${Date.now()}` value as broker or delivery identity.
      Capture a broker-issued message/delivery identity when available; until
      independently bound, execution/attempt identity stays UNKNOWN.
- [ ] PF4B-QUEUE-02 — require the revision-qualified logical identity inputs
      on new embedding writes: packet, pass type, exact source revision, pass
      revision, producer/config identity, representation identity/revision,
      and input hash. Preserve a separate attempt identity for executions.
- [ ] PF4B-QUEUE-03 — rerun the duplicate classifier against a frozen cohort
      of newly qualified rows. Distinguish retry/redelivery candidates from
      separate executions only when logical identity and broker delivery
      evidence support it; never auto-deduplicate historical rows.
- [ ] PF4B-QUEUE-04 — consumer patch + terminal classification (2026-10-04).
      **Legacy classification (frozen, evidence-bounded):** the 9 divergent
      groups / 21 rows are `DIVERGENT_OUTPUT_METADATA_PROVEN` (two stored
      output variants per group, differing only in `embedding_norm`) with
      `VECTOR_DIVERGENCE`, `RETRY` and `LEGITIMATE_REEXECUTION` all UNPROVEN;
      execution identity is `LEGACY_EXECUTION_IDENTITY_UNRECOVERABLE` unless an
      external broker log later proves attempt identity. The 3 groups that
      repeat a variant are `REPEATED_OUTPUT_METADATA` only (a matching
      `embedding_norm` does not make them retries). No dedupe, no uniqueness
      constraint.
      **Identity split (no new type; PF4C already owns the logical half):**
      logical = existing `passIdentityHash` (packet_key + source_revision +
      pass_name + pass_revision + input_hash); execution = that + `execution_id`
      + broker message identity. The execution half has no recorded home yet.
      **Code (commit after d42287db21, `phase-b-queue-consumer-embedding{,-batch}.mts`):**
      writers (raw INSERT, constant `pass_key` `embeddinggemma_summary_embed_v1`)
      now persist `provenance.broker` (messageId, deliveryTag, redelivered,
      routingKey, consumerTag), `input_hash` = sha256 of the summary, and
      `output.representation_id=semantic_768` + `model_tag` (artifact revision
      null: `:latest` is not an immutable revision). A failed ledger write now
      requeues instead of acking. Still NULL: `source_revision`,
      `pass_revision`, `pass_identity_hash` (messages do not carry them; not
      invented), so `PF4B-QUEUE-02` stays open. NOT run against the DB: the
      INSERT's `$12` mapping is read-checked only; a persistent DB failure now
      requeues indefinitely (needs a retry cap or DLQ).
- [ ] PF4B-QUEUE-05 — bounded redelivery / DLQ for the embedding consumers
      (2026-10-04). `sveltekit-frontend/src/lib/server/queue/embedding-consumer-retry-policy-v1.ts`
      (+ spec 8/8) owns the pure policy; both `phase-b-queue-consumer-embedding{,-batch}.mts`
      call `processDeliveryV1`. Failure (embedding null, ledger write false,
      summary update false, thrown error, unparseable body) -> `nack(requeue)`
      up to `EMBED_CONSUMER_MAX_ATTEMPTS` (default 3), then publish the original
      body + headers to the companion queue `atlas.enrichment.embedding.dlq`
      (confirm channel) and ack the original; if the DLQ publish fails the
      message is requeued, never dropped. A classic queue cannot gain a DLX
      without PRECONDITION_FAILED, hence the explicit companion queue. The DLQ
      path writes no `analysis_pass_results` row. Identities kept separate:
      broker identity = broker `messageId` else a content digest (never a
      timestamp); logical input key = packet_key + input_hash + `semantic_768`;
      execution id = consumer run + delivery tag + attempt (all three persisted
      under `provenance.execution`). Summary-update failures now count as
      failures (they were silently acked before). KNOWN LIMITS: the attempt
      counter is in-process, so a consumer restart resets it; a retry after a
      failed summary update can add a second ledger row for the same logical
      input (distinguishable by execution id, but still a PF4B-style duplicate
      until an idempotent upsert on logical identity exists); nothing was run
      against RabbitMQ or Postgres, only the pure policy tests.
- [x] PF4C — prove `pass_key` semantics from code/history: it is job-scoped
      execution retry identity, not logical pass identity. Keep it unchanged;
      use the separate logical identity only when a stable `inputHash` is
      explicitly supplied, otherwise leave `passIdentityHash` NULL. Focused
      cross-job tests prove execution keys differ while qualified logical
      identities match; no DB writes or uniqueness changes are part of this
      proof. `sveltekit-frontend/src/lib/server/db/schema/analysis-pass-results.identity.spec.ts`
      now also pins deterministic-idempotent, stochastic-history, and
      observed-event semantics; isolated contract tests pass 2/2. This does
      does not resolve PF4B's 27 remaining queue-consumer embedding groups or
      authorize a migration/writer.
- [x] PF4D — read-only recovery census completed 2026-09-27. No values were
      backfilled: all 11,076 legacy rows have both revisions NULL; none has an
      exact historical source-revision binding at or before its execution time,
      and legacy producer provenance has no explicit source/pass revision.
      Current packet revisions are not safe substitutes for historical values.
      The recovery outcome is zero evidence-backed candidates; PF4E remains the
      separate gate for explicitly representing unresolved legacy rows.
- [ ] PF4E — mark unrecoverable rows explicitly `legacy-unresolved` (do not
      silently leave ambiguous NULLs — a typed status is queryable, a NULL
      that means "we don't know" vs NULL that means "not applicable" is not)
- [ ] PF4F — wire the writer; new rows MUST populate both revision fields
      (the shared `recordAnalysisPassResult` writer is called by
      `sveltekit-frontend/src/lib/server/analysis/worker.ts`; its generic path
      forwards nullable source/workspace/representation revisions, while a
      specialized `code_feature_registry` branch builds a richer source-bound
      input when a qualifying receipt exists. Live coverage remains sparse:
      the 2026-09-27 read-only census found only 27/11,103 rows with both
      source/pass revisions. A separate legacy importer,
      `scripts/atlas/analysis-pass-orchestrator.mts`, is explicitly
      `--apply`-gated and writes only `gemma4_summary_v1` rows with
      `input_hash` and `prompt_hash` NULL and no source/pass revision columns.
      Neither source explains the observed `embedding`/`cache_push` duplicate
      groups. PF4F remains open: new eligible rows must carry both revisions.)
- [ ] PF4G — prove duplicate-delivery idempotency on new writes
- [ ] PF4H — add DB uniqueness **only at the logical-materialization
      boundary** (a view or projection selecting current-eligible-per-
      `PassIdentity`), never directly on the append-only execution table

**Current interpretation note (2026-08-11)**: `analysis_pass_current` is the
current eligible-materialization projection, not the final universal truth
surface. The partial unique index is acceptable as a transitional safety
rail for legacy rows, but it is not yet the final semantic proof that future
stochastic history and deterministic idempotent passes are both handled
correctly.

**Target shape**:
```
analysis_pass_results        (append-only, many execution receipts — KEEP AS-IS)
        ↓
current_eligible_pass_result (one selected row per PassIdentity — NEW, view or table)
```

**Hard rule**: classify first, dedupe never by assumption, enforce uniqueness
only on the logical-result boundary once identity is proven. Do NOT
delete/collapse the 4,173 duplicate rows — they are legitimate execution/
training/eval history, not ingestion bugs.

**PF9 (incremental eligibility) blocked on PF4B–PF4H, not just PF4A.**

---

## PF4B — APPLIED (2026-08-11)

```sql
CREATE OR REPLACE VIEW analysis_pass_current AS
SELECT DISTINCT ON (packet_key, source_revision, pass_type, pass_revision, input_hash)
  id, packet_key, source_revision, pass_type, pass_revision, input_hash,
  status, output, scores, provenance, model_name, prompt_hash, temperature,
  created_at, updated_at
FROM analysis_pass_results
WHERE status = 'success'
ORDER BY packet_key, source_revision, pass_type, pass_revision, input_hash, created_at DESC;
```

Live now. Verified: collapses the known 5-row `packet:07040d2cb741`/
summarization duplicate group to exactly 1 row. `analysis_pass_current` =
6,903 rows vs. 11,076 raw rows in `analysis_pass_results` (untouched,
zero data loss — this is a VIEW, not a migration).

**Live-contract reconciliation (2026-08-11)**: the shared
`analysis_pass_results` schema/helper path in `sveltekit-frontend/src`
was aligned to the actual live table contract (`pass_key`, `packet_key`,
`pass_type`, `output`, `scores`, `index_push`, `provenance`, nullable
`source_revision` / `pass_revision`). The POS / concept-tagging proof
harness now writes through the shared ledger path and replays safely:
same `pass_key` reuses the existing receipt row instead of inserting a new
one.

**Tie-break rule used: `MAX(created_at)` (most recent wins).** Flagged
**NOT_PROVEN as a semantic choice** — per the prompt's own caveat, "most
recent" and "canonical" are not automatically the same thing for
non-deterministic LLM outputs (e.g. for `summarization`, is the 5th sample
actually better than the 1st, or just later?). This should be revisited
once PF4C (pass_key semantics) is resolved and once there's a real quality
signal to break ties on instead of recency. Current view is a reasonable
default, not a proven-correct one.

**PF4C–PF4H remain undone** — genuine design work (pass_key semantics
investigation, dependency DAG, invalidation engine, eligibility gate,
deterministic join proof) needing full context in a fresh session, not
rushed. Do not attempt these without re-reading PF4C's requirements above
first — they depend on git-history/caller investigation that wasn't done
this session.

**Re-verification pass (2026-09-05, read-only — reconciles this line against the "STEPS 2-3
APPLIED" section above, both same-day 2026-08-11 entries)**: this line's "PF4C-PF4H remain undone"
appears to predate the "STEPS 2-3 APPLIED" section earlier in this file (same date, different point
in the session) — live code confirms PF4C's core mechanism (the `passIdentityHash` field +
`resolveExecutionSemantics()` gate inside `recordAnalysisPassResult()`) IS implemented and live, not
undone. Re-checked each sub-item individually against current code/DB, not just the file's own
prose:

- **PF4B (materialization view) — confirmed live.** Ran
  `npm run atlas:pass-fabric:report` (`scripts/atlas/report-pass-fabric-proof.mts`) fresh:
  `currentBoundaryKind: "view_only"`, `rawRows: 11095` (11,076 → 11,095, +19 rows since this file
  was last dated — expected drift), `currentRows: 6903` (still matches this section's claim
  exactly), `uniqueConstraintPresent: false`.
- **PF4C (identity/execution hash split) — source and fixture proof refreshed**:
  `pass_key` remains the execution retry identity, while logical reuse queries
  `passIdentityHash`. A stable caller-provided `inputHash` is required to emit
  that logical hash; missing/blank input hashes now produce `NULL`, not a
  job-scoped fallback. The idempotency fixture supplies the stable hash it
  claims to exercise. Focused analysis-pass and lexical-adapter suites pass
  15/15. This does not establish population coverage or authorize DB
  uniqueness/materialization; those remain separate gates.
- **PF4D historical checkpoint (2026-09-05; recovery/backfill was then unproven), and found to be a much smaller
  problem in practice than "wire the writer" suggests.** New diagnostic script
  `scripts/atlas/audit-pass-fabric-revision-population-v1.mts` (`npx tsx
  scripts/atlas/audit-pass-fabric-revision-population-v1.mts` from `sveltekit-frontend/`) queries
  the aggregate (not sampled)
  population rate: of 11,095 total rows, only **16** have `pass_identity_hash` populated and only
  **19** have `source_revision`/`pass_revision` populated — as of the newest row in the table
  (2026-08-25, two weeks after the 2026-08-11 fix). The writer's *capability* to populate these
  fields is real and live (confirmed above), but essentially none of the real worker traffic since
  the fix has actually exercised it — `worker.ts`'s default ledger-input path falls back to
  `sourceRevision: ... ?? null` when `passResult`/`jobResult` don't carry a source revision, which
  is evidently the common case; only the `codeLedgerInput` branch (line ~469-470, gated on a
  `codeEvidenceReceipt` being present) reliably threads a real `sourceRevision` through. PF4F should
  be read as "the writer *can* populate both fields when the caller provides them, not that it does
  so in practice yet" — a narrower, more precise finding than either "zero code paths write" (the
  pre-2026-08-11 framing) or "wired" (which could be misread as "populated across the board").
- **PF4D refresh (2026-09-27; read-only):** current population is 11,103 rows: 27 have both
  revisions, zero have only one, and 11,076 legacy rows have neither. No legacy provenance row
  carries an explicit source/pass revision. Although 1,304 legacy rows join to a packet with an
  exact source-ref match, every such packet was updated after the pass execution; the current
  revision is therefore not historical evidence. No exact workspace-source binding was observed
  at or before pass execution. PF4D closes as **zero evidence-backed recovery candidates**; no
  backfill or schema change was performed. PF4E remains open for explicit unresolved-state handling.
- **PF4E (mark unrecoverable rows `legacy-unresolved`) — confirmed still not done.** `rg
  "legacy-unresolved|legacy_unresolved"` across `src/` returns zero matches.
- **PF4G (duplicate-delivery idempotency on new writes) — not independently re-proven this pass**
  (would need a live double-submit test against a `deterministic_idempotent` pass; out of scope for
  a read-only verification).
- **PF4H (DB uniqueness only at the materialization boundary) — confirmed still not done**, per the
  same `uniqueConstraintPresent: false` result above; `analysis_pass_current` remains a plain view,
  not a uniqueness-enforcing materialization.

---

## ADDENDUM (2026-08-11): Gate 0 + Contract Additions from Review

External review of the Layer 2-4 TODO + Master Feature Ladder correctly
identifies that the missing `atlas_packets` writer (found session 197, Layer
2 Gate 1) is the actual blocking dependency for the whole Pass Fabric — not
a parallel concern. Adding as **new PF0, renumbering nothing else** (existing
PF1-14 stay as-is, this just inserts a harder gate in front of all of them):

### PF-G0: PACKET_IDENTITY_WRITER_PROVEN (blocks all other PF work)

Restated from session 197: `grep` found reads of `packet_key` across
`ace-packet-reader.ts`, `ace-materializer.ts`, etc., but **zero INSERT/UPSERT
into `atlas_packets`** and no located `identity-worker.ts`. Until this is
proven, every downstream pass (structural, lexical, semantic, graph) is
attaching results to an identity whose write path is undefined — a
correctness risk, not just a completeness gap.

**Resolution choice (2026-08-11)**: `packet-key-builder.ts` is the canonical
logical packet identity minting authority. `compute-packet-key.ts` remains
only as a compatibility / scoped-address helper for workspace-scoped flows.
The packet writer path should derive the logical key from canonical
structural fields and must not invent packet identity with a random ULID.

**Action**: locate or rebuild the deterministic writer:
`AstUnit → packet identity → atlas_packets INSERT/UPSERT (packet_key,
source_revision, representation_revision, producer_revision)`. This must
land and be proven **before** PF6/PF7 (CPU worker pool) or PF9 (incremental
eligibility) — those assume packets already have stable identity to key off.

### PF-G0 RECONCILED (2026-08-31, doc-accuracy pass — no code changed)

A later session (memory: `SESSION-200-PACKET-IDENTITY-ALIAS-CONVERGENCE.md`,
2026-08-21) ran the full P0 packet-identity audit this addendum called for
and closed most of PF-G0's concern, though not by "locating a missing
writer" — the finding was sharper than that. Live-verified this pass that
both artifacts below still exist in the tree:

- `sveltekit-frontend/src/lib/server/atlas/identity/packet-identity-resolver.ts`
  — `resolveCanonicalPacketKey(inputKey)`: direct-row match first, alias-table
  fallback, throws typed `PacketIdentityUnresolvedError` on failure (no
  silent fallback). Smoke test:
  `sveltekit-frontend/scripts/smoke-packet-identity-resolver.mjs`.
- `sveltekit-frontend/drizzle/manual/atlas_packet_identity_aliases.sql` —
  live table `atlas_packet_identity_aliases`, additive, zero PK/FK mutation
  on `atlas_packets`.

**What was actually found** (supersedes the "zero INSERT/UPSERT, no
identity-worker.ts" framing above — writers do exist, plural, and mostly
agree): 58,304 of 61,660 live rows use `packet:<12hex>` (sha256 of
`canonicalSourceRef(source_ref)`, truncated), written by
`scripts/atlas/backfill-summary-layers-from-chunks.mjs::derivePacketKey()`.
3,294 rows carried a divergent `ace:packet:<12hex>` prefix — traced to a
**one-line typo** in `scripts/atlas/register-orphaned-chunks.mjs:91`, same
hash algorithm, not a competing scheme. That typo is fixed going forward;
the 3,294 already-written rows were aliased (not renamed, to avoid the
12-table FK-cascade risk a live rename would trigger) rather than migrated.
A full exhaustive sweep (`P0-4 residual`) found several more `*PacketKey()`
builders in the repo, all confirmed dormant/dead (zero live rows) except two
dry-run-only backfill scripts that have never actually been run for real.

**`packet-key-builder.ts::computePacketKey()`** — the function this
addendum names as "the canonical logical packet identity minting
authority" — is real, has 4 live callers, but computes a **structurally
different, node-scoped** key (hashes `source_ref + tree_node_id + title_id`)
than the file-scoped key that's actually live in 58,304+ rows. Session 200
deliberately did NOT collapse this discrepancy — it's frozen as an open
product question (`CURRENT_LIVE_IDENTITY` vs `FINAL_PACKET_IDENTITY_V2 —
NOT_YET_PROVEN`) in a doc comment on that file, not resolved. A
mismatch-guard (`resolvePersistedPacketKey()` in
`semantic-packet-writer.ts`) throws `PACKET_KEY_MISMATCH_CANONICAL_RESOLUTION`
if a caller ever supplies both identity shapes' inputs together — this is a
real, live, untriggered landmine, not inert code.

**Still open, not closed by Session 200**:
- P0-6 (historical PK rename to collapse the 3,294 aliased rows into the
  canonical format) — deliberately deferred, low risk if ever done (only 1
  of the 3,294 rows has a real downstream FK reference), but not done.
- The file-scoped vs. node-scoped grain question above.
- Whether `PF-G0: PACKET_IDENTITY_WRITER_PROVEN` should be marked done as
  originally scoped ("prove a deterministic writer exists") is now `true` —
  writers exist and are traced — but the broader identity-uniqueness
  property PF6/PF7/PF9 actually need ("one packet, one key, no ambiguity")
  is `PARTIAL_PROVEN`, not `PROVEN`, given the two points above. Treat PF-G0
  as unblocking PF6/PF7 (worker pool has something stable to key off for the
  dominant 58,304+ rows) but NOT as licensing PF9's eligibility query to
  assume every `packet_key` uniquely resolves — it must route through
  `resolveCanonicalPacketKey()`, not raw string equality, until P0-6 lands.

**Current code reconciliation (2026-10-04):** the live 12-hex compatibility
recipe now has a shared implementation in
`scripts/atlas/lib/canonical-source-ref.mjs::legacyPacketKeyFromSourceRef()`.
The audited packet-related scripts import it; the same module rejects
truncation collisions and duplicate key/source pairs, and its focused static
writer/guard suite passes 4/4. `upsert-whole-codebase-atlas-packets.mjs` is
apply-quarantined pending revision-qualified packet admission. This proves a
shared legacy recipe and code-level collision behavior only; it does not
resolve file-vs-node packet grain, prove every production caller/runtime, or
replace live-table collision/readback evidence. Keep the 64-hex builder and
V2 scheme distinct; do not infer one from the legacy 12-hex population.

**Live collision/readback (2026-10-06; PostgreSQL `READ ONLY` transaction):**
`atlas_packets` has 61,718 rows, one row with a missing/empty `source_ref`, and
the unique constraint `atlas_packets_packet_key_key` on `packet_key`. Recomputed
`packet:` + first 12 SHA-256 hex from stored source refs independently matches
all 58,362 dominant 12-hex rows. There are zero groups where distinct current
source refs produce the same truncated key. This is current-row evidence only:
the unique constraint prevents duplicate stored keys, and the query cannot
detect historical rows silently skipped by an older `ON CONFLICT DO NOTHING`
writer without an independent complete expected-source denominator. The
admission writer's full-table and intra-batch collision guards remain
necessary; no insert or other data change was performed.

**PLAYWRIGHT-CONFIG-ROLE-01 (2026-10-04; read-only):**
`playwright.config.ts` is the general E2E owner (Chromium and WebGPU projects,
dev-server policy, global setup/teardown). `playwright.screenshot.config.ts`
is a lightweight screenshot-capture config (single Chromium project, fixed
local base URL, no global setup/teardown); its name does not establish visual
baseline comparison. No `toHaveScreenshot` assertion appeared in the scanned
E2E tree. The repository contains additional Playwright configs, so the role
census is partial; do not merge configs, create/approve goldens, or invoke the
general config as a read-only proof because its global fixtures seed/clean DB.

**Fresh side-effect confirmation (2026-10-06; source inspection only):** the
frontend general `tests/global-setup.ts` directly deletes stale `[PW-TEST]`
case rows, creates seeded cases through `/api/cases`, and writes a local IDs
file; `tests/global-teardown.ts` directly deletes `[PW-TEST]` cases and removes
that file. The `PLAYWRIGHT_SKIP_GLOBAL_SETUP` switch skips both hooks, but does
not establish that individual specs are read-only. Do not launch the general
config for attribution or a read-only proof. The screenshot config has capture
enabled but no discovered `toHaveScreenshot` baseline assertion, so classify
it as capture-only, not visual-regression proof. No browser/config was run and
no database or filesystem fixture was changed. Remaining gap: inspect each
intended bounded spec and its helpers for per-test mutations before selecting a
safe isolated role; config-level `webServer` and `outputDir` can also start
services or create artifacts and must be accounted for.

**Fresh syntax-only config inventory (2026-10-06):** enumerated 11
repository Playwright configs; 7 parse and 4 fail syntax validation. The
additional failure is `sveltekit-frontend/playwright.json-validation.config.js`
at line 69, so its desktop/mobile JSON-validation role is intended but not
executable in its current form. The other invalid configs remain
`playwright.quick.config.ts`, `playwright.simple.config.ts`, and
`playwright.smoke.config.js`. Validation used TypeScript `transpileModule` and
`node --check` only. No Playwright CLI, browser, global setup/teardown, or test
database was invoked. Updated role report:
`docs/reports/playwright-config-roles-v1-20261003.md`. Per-spec side effects
remain unclassified; do not mark a config read-only based on syntax or config
shape alone.

**Bounded spec-side-effect review (2026-10-06; source inspection only):**
`tests/all-routes-screenshot.spec.ts` is not a safe read-only role: it visits
case/evidence/admin routes, captures screenshots under `test-results/`, and
has no route-level mutation isolation. Its route-analysis case only logs
diagnostics, but the suite cannot be classified safe as a whole. The
`playwright.screenshot.config.ts` project has no global hooks, yet enabling
screenshots still writes artifacts and does not make the selected specs
read-only. The accessibility suite performs interactions through
`AccessibilityTester`; its helper side effects have not been fully traced.
No Playwright command was run, and no browser, app server, fixture, or
database was touched. Keep `PLAYWRIGHT-CONFIG-ROLE-01` open until a narrowly
selected spec plus all imported helpers are inspected and its `webServer`,
output, and network effects are explicitly bounded. This is an exclusion
result, not a test pass.

**Screen-reader probe follow-up (2026-10-06):** the single selected
`screen reader compatibility` case was attempted with the screenshot config
and output redirected to a temporary directory. It failed in `beforeEach`
before browser navigation: `AccessibilityTester` was imported with
`import type` but instantiated as a runtime value. The import is now a value
import. The app at `127.0.0.1:5173` did not answer the preflight GET within
five seconds, so the live case was not rerun and no app behavior is claimed.
Playwright wrote its failure screenshot only under the temporary output
directory. The case implementation itself navigates to `/` and inspects
ARIA/heading attributes; broader tests include keyboard and preference
controls and are not interchangeable with this read-only candidate. Focused
source fix is not a Playwright pass; `PLAYWRIGHT-CONFIG-ROLE-01` remains open
pending a controlled running app and a successful isolated read-only case.

**Targeted discovery-only recheck (2026-10-06):**
`playwright test --list --config=playwright.config.ts
tests/all-routes-screenshot.spec.ts` and the same command with
`playwright.screenshot.config.ts` each discovered the same 52 tests in that
one file. This proves the screenshot config does not isolate a distinct visual
baseline suite; it overlaps the general E2E suite. No tests or browser were
run. Unfiltered `--list` under the general config failed discovery with
`TypeError: Cannot redefine property: Symbol($$jest-matchers-object)` while
loading Vitest expectations and reported zero tests; this is a discovery
failure, not a test result. The screenshot config has no `testMatch` or
`testIgnore`, so its default discovery scope is broader than the selected
52-test file and remains unqualified. Keep both configs unchanged and
`PLAYWRIGHT-CONFIG-ROLE-01` open; no test execution, server startup, database
fixture mutation, or screenshot output occurred in this recheck.

**Live probe recheck (2026-10-07 20:33 UTC; GET only):**
`/api/health/ready` returned HTTP 200 with `ready=true` and PostgreSQL/Redis/Qdrant/Neo4j/Ollama
probes healthy (`engram_embed` optional and down); a bounded GET to `/` timed out after 4 seconds.
The standard Playwright config still declares `webServer`, `globalSetup`, `globalTeardown`, and
`test-results/` output. No browser/test was launched: readiness does not establish route usability
or make the current role safe, and the generic config has service/artifact side effects. Keep
`PLAYWRIGHT-CONFIG-ROLE-01` open pending a responsive app route and a reviewed isolated spec/config.

**Fenced browser GET smoke (2026-10-07):** a one-off Chromium read-only harness
visited `http://127.0.0.1:5173/` without loading the general Playwright config,
global hooks, or screenshot helpers. The page returned HTTP 200 and rendered
three `<main>`/main-region candidates; the harness blocked every method other
than GET/HEAD/OPTIONS and observed zero blocked non-safe requests. It wrote no
screenshots or test artifacts. This proves one bounded browser GET only; it
does not close the repository-wide config/spec role census or validate a full
Playwright test suite. Keep `PLAYWRIGHT-CONFIG-ROLE-01` open.

**Narrow accessibility-spec source review (2026-10-07; no execution):** the
`screen reader compatibility` case calls `AccessibilityTester` once, whose
selected method performs `page.goto('/')` and DOM/ARIA reads; the constructor
has no side effects. The same test file also has keyboard, AI-feature, focus,
and preference interactions, so the file is not read-only as a whole. The
screenshot config has no global hooks or `webServer`, but discovers broadly
under `tests/` and enables screenshot output. A grep-selected run with a
scratch output directory may be a bounded candidate, but page-load network
effects have not been fully traced or blocked. No Playwright command was run;
do not call this test lane safe or proven yet.

**Bounded legal-library spec (2026-10-17; executed):** `tests/e2e/legal-corpus-search.spec.ts` (12 tests) and the six
`tests/e2e/route-forensic/{library,library-detail,library-api,legal-corpus,legal-corpus-detail,legal-corpus-api}` specs
(30 tests) passed against a running dev server (`DEV_BYPASS_AUTH`) using the general config with
`PLAYWRIGHT_SKIP_GLOBAL_SETUP=true` (no `[PW-TEST]` seed/cleanup). Effects: reads and search POSTs only; the upload form
is opened but never submitted; the general config's `test-results/` is wiped each run, so the forensic JSON goes to
`logs/task-output/legal-corpus-e2e-errors.json`. Not traced: the storage side effect of `recordSearchQuery` in the search
routes. This is one bounded, executed role for the legal-library routes, not closure of `PLAYWRIGHT-CONFIG-ROLE-01`.
Tracking: `legal/openspec/changes/legal-corpus-california-codes/tasks.md`.

### Job identity key (apply to PF4 ledger + PF1 queue going forward)

The review's job_identity composite is stricter than what's currently in
`analysis_pass_results`: `(packet_key, source_revision, pass_family,
pass_revision, producer_revision, input_hash)` — adds `pass_family` (groups
e.g. `ast_symbols`/`lexical_features` under a family) and `producer_revision`
(which the live table doesn't have as a column). Note for a future PF4
follow-up ALTER, not urgent — current partial unique index already unblocks
idempotency for the common case.

### okf-resolved pass definitions (new concept, not yet built)

Proposal: pass scheduling shouldn't hardcode concurrency/ordering per pass —
resolve a versioned `AtlasPassDefinition` (owner, truthClass:
deterministic/observed/derived/approximate, executionClass: cpu/nlp_sidecar/
gpu_model/graph/telemetry, orderingScope: none/packet/workspace, requires[])
and dispatch against its `executionClass`. This generalizes PF6's resource-class
idea (CPU_LOCAL/NLP_HTTP/GPU_BATCH/LLM_SERIAL_BOUNDED) into a real schema-backed
registry instead of a hardcoded map. **Defer until PF6/PF7 land** — don't
build the generalized registry before the concrete 4-class version proves out.

### Fork-join tool cap stays a query-executor policy, not Pass Fabric concurrency

Confirms PF12's own framing (`executeToolBatch(maxParallel=3)`) is correctly
scoped to the **agent query path**, separate from Pass Fabric's per-executionClass
concurrency (CPU 4-8, embed 3, entity 2, etc.). Already reflected correctly
in SPEC.md's Architecture Layers table — no change needed, just confirms the
existing design was right.

### Deterministic replay as the real completion gate

Adding as new validation gate **G8** (after existing G1-G7):
> Same `source_revision` replayed twice → same packet IDs, same event set,
> same ontology links, same feature inputs, same deterministic baseline
> ranking. Completion order (which worker finishes first) must not affect
> the result — revision + input_hash determine validity, not arrival order.

This is the test that actually proves PF5 (idempotency) + PF9 (incremental
eligibility) work together correctly, not just that they don't crash.

### Explicitly out of scope for this OpenSpec (tracked elsewhere, don't pull in)

The review also covers Kanban integration (§15-16), NLP index coverage
validator (§19), and the full Layer 3/Layer 4 metrics-topology-runtime-training
ladder — these are real but belong to `parent-atlas-graph-analysis-contract`
and the Layer 2/3/4 compiler-output TODO, not to this Pass Fabric spec. Do
NOT merge them into PF1-14 — this spec stays scoped to: durable queue,
worker concurrency, CPU/GPU resource classing, cache batching, tool executor.
Cross-reference only.

### Revised priority order (supersedes "start with PF1" — PF1-3 already done)

1. **PF-G0**: `PARTIAL_PROVEN` as of Session 200 (2026-08-21) — writers exist
   and are traced (see "PF-G0 RECONCILED" above); route through
   `resolveCanonicalPacketKey()` rather than raw `packet_key` equality until
   the file-scoped/node-scoped grain question and P0-6 rename land. No
   longer "not yet started."
2. PF4 follow-up: find/build `analysis_pass_results` writer (in progress, see above)
3. PF6/PF7: CPU worker pool + move structural passes onto it
4. PF9: incremental eligibility (needs PF-G0 resolver wired in + PF4 writer first)
5. PF10/PF11: NLP pass DAG + bounded Ornith
6. PF12/PF13: tool executor + real graph multi-hop

### title_id: the missing hash input to `computePacketKey()` (2026-09-07, connects directly to PF-G0)

A separate Layer-2-backlog reconciliation this session (`parent-atlas-workstation-todo.md`)
independently found that `title_id` — one of the three hash inputs to
`packet-key-builder.ts::computePacketKey()` (`source_ref + tree_node_id + title_id`, see the
PF-G0 section above) — has **zero real producers anywhere in the repo**. Every assignment
site (`classification-envelope-v1.ts`, `feature-extraction-v1.ts`, `graphify-task-candidate.ts`,
`ontology-linked-tuple-v1.ts`, `semantic-packet-v1.ts`, and the materializer in
`enriched-tree-node-contract.ts`) is either a pass-through of an already-`undefined`/`null` value
or, in the materializer's case, a hardcoded `const titleId: string | undefined = undefined;`
(line 113). Its documented meaning (`packet-canonical.ts:25`) is a semantic grouping slug
(`auth.session.validation`, `session-management`), not identity material — so `computePacketKey()`
hashing it as an identity input was already a design question per PF-G0's own framing
(`CURRENT_LIVE_IDENTITY` vs `FINAL_PACKET_IDENTITY_V2 — NOT_YET_PROVEN`), but this adds a second,
more basic blocker: **even if that node-scoped identity scheme is chosen, it cannot run today**,
because one of its three inputs is never populated. `computeTreeNodeId()` (the standalone
`tree-node-id-extractor.ts` implementation, distinct from the live `TreeNodeIdentityAuthoritySchema`
that `enriched-tree-node-contract.ts` actually reads `tree_node_id` from) is also a dead orphan —
zero callers anywhere in `src/` — and should be marked `DEAD_SUPERSEDED`/archived rather than wired
in, per this file's own Duplication Prevention rule, so a future agent doesn't accidentally treat
it as the tree-node-id authority.

**Do not open a new OpenSpec change for this** — it's the same `packet_key`/identity surface PF-G0
already owns. Bounded next step, once PF-G0's file-scoped/node-scoped grain question is actually
decided (not before): write a real `titleId` derivation (deterministic slug from summary/
classification, not a hash/UUID) and wire it into `materializeLinkedTupleDraftsFromEnrichedTreeNode()`.

### LEXICAL-PASS-WRITER-01 — first slice landed and independently re-verified (2026-09-07)

A pure, deterministic `lexical` pass writer landed this session, matching the design discussed
above and independently re-checked line-by-line (not accepted from a self-report):

- `sveltekit-frontend/src/lib/server/analysis/lexical-feature-registry-v1.ts` —
  `runLexicalFeatureRegistryV1()`, a pure function (no I/O, no DB) producing
  `identifiers`/`literals`/`normalizedTerms`/`symbolTerms`/`tokenStats` from raw source content via
  a hand-written comment/string-aware scanner. Explicitly `canonicalAuthority: false`,
  `writesPerformed: false` in its own output schema — matches its stated non-goal (no AST, no NLP,
  no embeddings, no DeepSeek).
- `sveltekit-frontend/src/lib/server/analysis/lexical-pass-ledger-adapter-v1.ts` — converts a
  registry result into the existing `AnalysisPassLedgerInput` shape, throws
  `LEXICAL_PASS_PACKET_KEY_REQUIRED` if `packetKey` is missing (no unqualified rows possible), and
  `proveLexicalPassAdmissionV1()` runs the adapter twice and byte-compares the stable-stringified
  output to prove determinism — still zero DB writes.
- `sveltekit-frontend/src/lib/server/db/schema/analysis-pass-results.ts` — correctly **extended**,
  not duplicated: `git diff` shows exactly one line added
  (`lexical_features: 'deterministic_idempotent'` in the existing `KNOWN_PASS_EXECUTION_SEMANTICS`
  map from the PF4/Session-198 `executionSemantics` correction above). No parallel schema created.

**Independently re-verified, not taken on the report's word**:
- `npx vitest run` on both spec files: **12/12 pass** (6 + 6), confirmed live — matches the claim.
- `npx tsgo --noEmit`: zero errors reference any of the three files.
- `npx openspec validate --strict parent-atlas-pass-fabric`: `Change 'parent-atlas-pass-fabric' is valid`.
- **One real discrepancy found**: `docs/reports/lexical-pass-writer-v1.json`'s own
  `focusedTests: {"passed": 11, "failed": 0}` undercounts by one — actual is 12/12. Minor, but
  flagging it per this repo's evidence-integrity rule (a report claiming test counts is itself a
  claim that should be checked, not just trusted because it looks like a receipt).

**Still open, not yet done** (per the report's own `openGates` and the adapter's own doc comment):
`LEXICAL-PASS-WRITER-01D` — actually calling `recordAnalysisPassResult()` against an explicitly
authorized fixture and reading it back to confirm duplicate delivery reuses the same logical pass
(no live DB write has happened yet, by design) — and `TITLE-ID-SEMANTIC-GROUPING-WRITER-01` above,
unchanged.
7. PF14: tricubic quarantine (low priority, do whenever)

**Goal**: Idempotency + incremental eligibility.

**Schema**:
```sql
CREATE TABLE analysis_pass_results (
  id UUID PRIMARY KEY,
  packet_key TEXT NOT NULL,
  source_revision TEXT NOT NULL,
  producer TEXT NOT NULL,
  producer_revision TEXT NOT NULL,
  pass_name TEXT NOT NULL,
  pass_revision TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  output_hash TEXT NOT NULL,
  status TEXT CHECK (status IN ('success','failed','skipped')),
  result_json JSONB,
  evidence TEXT[],
  device TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  
  UNIQUE(packet_key, source_revision, pass_name, pass_revision, input_hash)
);
CREATE INDEX ON analysis_pass_results(packet_key, source_revision);
```

**Acceptance**:
- [ ] Schema created
- [ ] Migration applied

---

## PF5: Enforce Idempotency Uniqueness (30m)

**Goal**: No duplicate pass results.

**Change**: On executeJob success, write to analysis_pass_results with ON CONFLICT DO NOTHING.

**Acceptance**:
- [ ] Duplicate enqueue → UNIQUE constraint rejected, logged
- [ ] Test: run same packet + pass_name twice → only one result_row

---

## PF6: CPU Worker Pool (2-6 threads) (1.5h)

**Goal**: Parallelism for CPU work.

**File**: New `src/lib/server/workers/cpu-pool.ts`

**Exports**:
```typescript
class CpuWorkerPool {
  constructor(count: number); // clamp(availableParallelism(), 2, 6)
  dispatch(jobId: string, work: () => Promise<any>): Promise<any>;
  shutdown(): Promise<void>;
}
```

**Acceptance**:
- [ ] Pool created with correct thread count
- [ ] Jobs dispatch to available workers, queue when full

---

## PF7: Move Structural Passes to Workers (1h)

**Goal**: Offload CPU-intensive work.

**Passes** → CPU workers:
- `structural_v1` (tree-sitter)
- `ast_grep_v1`
- `entropy_v1`
- `feature_normalization_v1`

**Change**: In executeJob, check pass_name resource class, dispatch to workerPool.

**Acceptance**:
- [ ] tree-sitter job routed to worker pool, not event loop
- [ ] 2-3 worker threads active during structural pass

---

## PF8: Valkey Batch Cache Contract (1h)

**Goal**: No single-key Redis operations.

**File**: `src/lib/server/cache/atlas-hot-cache.ts`

**Interface**:
```typescript
interface AtlasHotCache {
  mgetPassResults(keys: string[]): Promise<(AnalysisPassResult | null)[]>;
  msetPassResults(entries: [string, AnalysisPassResult][]): Promise<void>;
}

class ValkeyCacheImpl implements AtlasHotCache {
  async mgetPassResults(keys: string[]) {
    const batches = chunk(keys, 128);
    // MGET each batch, not GET each key
  }
  async msetPassResults(entries: [string, AnalysisPassResult][]) {
    const batches = chunk(entries, 128);
    // MSET each batch, not SET each key
  }
}
```

**Acceptance**:
- [ ] No direct redis.get() / redis.set() calls
- [ ] All batched MGET/MSET with max 128 keys

---

## PF9: Incremental Eligibility Query (1h)

**Goal**: Skip already-processed packets.

**Query**:
```sql
SELECT ap.* FROM atlas_packets ap
LEFT JOIN analysis_pass_results apr 
  ON ap.packet_key = apr.packet_key 
  AND ap.source_revision = apr.source_revision 
  AND apr.pass_name = $1 
  AND apr.pass_revision = $2 
  AND apr.status = 'success'
WHERE apr.id IS NULL
LIMIT 1000;
```

**Acceptance**:
- [ ] Corpus re-run skips 99%+ packets from prior run
- [ ] Only new/stale packets enqueued

---

## PF10: NLP Pass DAG Ordering (1h)

**Goal**: Semantic passes depend on linguistic facts.

**Order**:
1. structural_v1 (tree-sitter)
2. ast_grep_v1 (AST indexing)
3. linguistic_v1 (spaCy NLP sidecar)
4. semantic_768_v1 (embedding, after linguistic facts available)
5. optional: ornith_pattern_v1 (enrichment)

**Change**: Add pass_depends_on field, check before enqueue.

**Acceptance**:
- [ ] linguistic_v1 enqueued before semantic_768_v1

---

## PF11: Bounded Ornith Enrichment (1h)

**Goal**: Ornith only on changed/underconfident/complex/high-authority packets.

**Conditions**:
```typescript
shouldRunOrnith(packet) {
  return packet.sourceChanged 
    || packet.semanticConfidence < 0.65
    || packet.structuralComplexity > threshold
    || packet.authorityPercentile > 0.95;
}
```

**Acceptance**:
- [ ] Ornith skipped on trivial packets
- [ ] Cost tracking: < 5% of total GPU time

---

### Cross-reference (2026-09-07): a live, simpler tool executor already exists elsewhere and must
### be reconciled with this PF12 design before PF12 is built, not left as a second peer owner

`sveltekit-frontend/src/lib/server/ai/acp-rpc-loop.ts::executeToolCallsInParallel()` is real, live,
and already runs same-turn MCP tool calls concurrently today (`Promise.all`, no `maxParallel` cap,
no `effect: 'read'|'write'` distinction, no `dependsOn` DAG) — a plain fork-join with no admission
policy at all. PF12 below specs a DAG-aware, effect-flagged executor for a different call path
("agent queries"). Per this repo's Duplication Prevention rule: before implementing PF12's
`executeToolBatch()`, check whether it should *replace* `executeToolCallsInParallel()`'s call site
in `acp-rpc-loop.ts` (one canonical tool-executor owner) rather than becoming a second, parallel
implementation of "run several tool calls with some concurrency bound." Neither one currently has a
`resourceKey`-based keyed-write-serialization concept (PF12's `effect: 'read'|'write'` is coarser
than that) — flagged as an open correctness gap on both paths, not just the ACP RPC one: no MCP tool
registered in this repo mutates shared state today, so there is no live incident forcing this yet,
but the eventual real fix is one shared executor with a per-tool concurrency policy, not two.

## PF12: executeToolBatch(maxParallel=3) (1.5h)

**Goal**: Fork-join tool executor for agent queries.

**File**: `src/lib/server/executor/tool-batch.ts`

**Interface**:
```typescript
interface ToolCall {
  id: string;
  tool: string;
  input: unknown;
  effect: 'read' | 'write';
  dependsOn?: string[];
}

async function executeToolBatch(
  calls: ToolCall[],
  maxParallel: number = 3,
  timeoutMs: number = 30000
): Promise<ToolResult[]>
```

**Logic**:
- Build DAG
- Batch ready calls (up to maxParallel)
- Unblock dependents as results arrive
- Error if deadlock

**Acceptance**:
- [x] 3 independent read calls execute in parallel
- [x] Graph expansion waits for ANN seed
- [x] Test: 5 calls → batched as [3] then [2]

**Proof (2026-09-28; fixture/code only)**: `src/lib/server/executor/tool-batch.ts`
is the shared bounded scheduler used by the existing ACP call path. Three
explicitly known mock-read tools may overlap (cap 3); unclassified tools are
serialized as writes. The scheduler validates dependencies/cycles, skips
dependents after prerequisite failure, and preserves input result order.
Focused tests passed 10/10 across the scheduler and ACP adapter; the full
SvelteKit check passed with 0 errors and 291 existing warnings. The ACP
dispatcher remains mock-only; this does not prove live MCP effect policy,
resource-key serialization, or production tool execution. No datastore writes
or model calls were made.

---

### HYPERRAG packet-incidence lineage — prerequisite to PF13 / MULTIHOP-FILL-01

**Authority boundary:** Graphify emits structural facts; the Parent Atlas packet
identity resolver binds exact endpoints; `PacketIncidenceLineageV1` binds those
facts to a frozen workspace/graph/source revision; PostgreSQL packet incidence
is the admitted materialization; HyperRAG is a read-only exact-revision
consumer. Neither taxonomy hyperedges nor HyperRAG may become the incidence
writer.

**Independent read-only PostgreSQL census (2026-10-04, `legal_ai_db.public`):**
`graphify_edges` exists but has no rows; `atlas_packet_incidence` does not
exist; `atlas_hyperedges` contains 62,802 taxonomy rows, all with
`packet_key IS NULL` (zero packet-keyed rows), although those rows have
workspace, graph, and source revisions plus evidence refs; and
`atlas_ontology_linked_tuples` exists but has no rows. Revision/evidence fields
do not turn a taxonomy relation into packet incidence without exact packet
endpoints. Re-stamping or refreshing these taxonomy rows cannot satisfy the
lineage gate. The local migration/writer files are untracked scaffolding, not
an admitted or production-wired writer. No writes were performed.

**Bounded live extractor probe (2026-10-04; diagnostic only):** the existing
8095 Tree-sitter provider processed the unchanged
`graphify-import-target-resolver-v1.ts` source revision
`sha256:3d7e0b30b5f387e6d547ea1fd42be1bb2da6ba00688e3edb6109c7d90743b2e9` and
returned 64 chunks, 344 raw edges, and 298 compiled reference facts. The
projection adapter initially grounded 292/298. The six unresolved facts
referenced TypeScript `type_identifier` nodes that the shared occurrence helper
did not include. After adding that node type, the focused Python tests pass
15/15 in the 8095 container, and the actual HTTP route now grounds all 298/298
facts with no reference-span diagnostics. The provider response remains
64 chunks/344 raw edges; `canonicalAuthority=false`, persistence was not
attempted, and `writesPerformed=false`. This proves exact source-span
extraction for this one source only. The diagnostic used
`git:2b01bba4ed3fa7358cb60f55a2b6eee2b1cdf6b4` as a base revision, not a sealed
working-tree/Graphify snapshot. It therefore does not prove packet endpoint
identity, production projection wiring, or graph-output revision lineage.
Four focused TypeScript files pass 29/29 tests. The container's read-only
source mount required a controlled sidecar restart to load the helper change;
no Graphify projection or database write was performed. A separate read-only
PostgreSQL check found `graphify_edges` still has zero rows and `graphify_files`
has no row for this probe's sourceRef, so this source cannot qualify for the
canonical packet-endpoint resolver cohort.

**Span-coordinate contract clarification (2026-10-04):** do not describe the
8095 HTTP span fields as raw Tree-sitter `Point` values. The live chunker
adapter's `startLine`/`endLine` are 1-based and its columns are zero-based
Unicode code-point counts; the converter maps those to zero-based output rows
and UTF-8 byte offsets. The converter regression uses an emoji prefix where
API column 8 maps to byte offset 11, and verifies the exact UTF-8 source slice.
The separate 298/298 live route span check validates resulting spans for this
one source. Therefore `8095 adapter→UTF-8 byte span` is proven for the bounded
probe; `8095 input column is already a byte column` is explicitly false. Do
not apply native parser point semantics directly across this adapter boundary.

**Production-consumer reachability (2026-10-04):** the ACE context assembler
calls `retrieveMultihopContext` from `context-assembler.ts`; that existing path
queries Qdrant and then performs a bounded Neo4j traversal over generic
`stableKey`/`sourceRef`/`id` matches and populates `neo4j_neighbors`. The
HyperRAG packet RPC forwards that field. In contrast, source search found no
non-test production caller for `executeKagQuickHopV1`,
`runKagQuickHopV1`, or `readKagHyperedgesStrictV1`; the PostgreSQL strict-reader
composition currently exists as library/test coverage only. The existing ACE
Neo4j path therefore proves a separate multi-hop implementation, not
revision-qualified packet-incidence consumption.

**Expanded read-only endpoint-join census (2026-10-04; correction):** an
initial query compared the wrong `graphify_files.source_revision` field; the
endpoint resolver correctly uses `code_source_revision`. Rechecking the live
database found 17,475 exact `source_ref` file/packet pairs, of which 15,985
also match `code_source_revision=atlas_packets.source_revision`. However, all
56,646 joined source/revision rows have NULL packet `byte_start`/`byte_end`, so
zero Graphify symbol spans can be contained by a packet. Zero file/packet pairs
match `graphify_files.workspace_revision=atlas_packets.workspace_revision_key`;
the current values belong to different revision sets. All 26,014
`graphify_files` rows have `source_revision_authority` unset/not `PROVEN`, and
44 lack a workspace revision. A separate exact `source_ref` join to
      `codebase_chunk_index` found zero matching code-source revisions or workspace
      revisions, so that projection does not currently fill the gap. This is not a
      usable endpoint-resolver cohort: exact source revision alone cannot substitute
      for packet span and workspace binding. The existing
      `atlas_chunk_packet_identity_links` projection also cannot qualify: all
      105,762 rows have NULL `source_revision`; its 4,517
      `EXACT_CANONICAL_ID` rows therefore do not prove source-revision lineage.
      Of 53,380 links joining to a `codebase_chunk_index` row, none has an exact
      source-revision binding. The census ran in a read-only transaction and
      rolled back.

**Existing chunk-lineage bridge census (2026-10-04; candidate-only):**
`atlas_packet_chunk_lineage` contains 125,065 rows whose exact `source_ref` and
`source_revision` match a `graphify_files` source and `code_source_revision`.
Joining `canonical_chunk_id` to `codebase_chunk_index.chunk_id`, then using the
chunk's line bounds, yields 35,171 symbol→packet candidates with
`EXACT_SINGLE_MEMBER` or `EXACT_MULTI_MEMBER` and `revision_status=PROVEN`.
However, none has `graphify_files.workspace_revision` equal to its packet's
`workspace_revision_key`. The joined `codebase_chunk_index` rows also have no
matching source/workspace revision fields, so their line bounds cannot be
independently bound to the graph file revision. This is a promising existing
bridge to harden, not admitted endpoint evidence; do not bypass the workspace
or chunk-revision checks.

**Revision/binding audit semantics (2026-10-06):** keep
`sourceRevision` (exact source-content version) distinct from
`workspaceRevision` (the admitted, coherent selected-source snapshot).
`observed_at` is observation provenance/freshness; database `created_at` and
`workspaceCreatedAt` describe record or workspace-instance creation, not
source/workspace revision identity. `file_path` is a locator; resolve it under
the canonical repository path policy to `canonical_source_ref` rather than
using it as a substitute for identity. Do not add timestamps or duplicate path
columns to manufacture lineage evidence. For packet cross-census, compare the
exact tuple `(canonical_source_ref, source_revision, workspace_revision)` to
the packet owner’s corresponding source/revision fields and `packet_key`, then
classify exact match, source-revision mismatch, workspace-revision mismatch,
missing packet, orphan packet, and duplicate binding separately. First group
bindings by `workspace_revision`; report each group’s source count and
`MIN(observed_at)`/`MAX(observed_at)` as freshness metadata. Select the target
cohort by its admitted workspace revision, not by global `MAX(observed_at)`,
which can combine rows from different snapshots. This is an audit/query
requirement, not a new schema or authority; the prior counts remain scoped to
their original query and are not retroactively reinterpreted as one coherent
latest snapshot.

**Grouped exact-tuple readback (2026-10-06; PostgreSQL
`REPEATABLE READ READ ONLY`, explicit rollback):** live schema confirms
`atlas_workspace_source_bindings` has `observed_at`, while
`atlas_packets` has `created_at` and no `observed_at`; packet locator
`file_path` is not a revision field. The selected admitted revision
`sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc`
contains 24,456 binding rows / distinct canonical refs. Group-local observation
range is a single instant, `2026-09-15T01:23:43.296Z`; it is old audit
provenance, not a current freshness signal. Exact comparison used
`(canonical_source_ref, source_revision, workspace_revision)` against
`(atlas_packets.canonical_source_ref, source_revision,
workspace_revision_key)`; the packet's integer `workspace_revision` was not
used. Binding-side outcomes: 2,473 refs resolve to exactly one packet, one
ref resolves to multiple exact packets, 13 have same-ref/same-workspace source
revision mismatch, 171 have a same-ref packet but both revisions differ,
21,798 have no packet with that canonical ref, and zero have a
same-ref/same-source packet in another workspace. Packet-side readback for the
selected revision found 16,151 rows / distinct packet keys: 2,475 exact
binding matches, 13,523 with no exact canonical-ref binding (including 126
without `canonical_source_ref`), and 153 with a same-ref binding but a
revision mismatch. `file_path` differed from `canonical_source_ref` on 13,551
packet rows, confirming it must remain a locator rather than a join fallback.
The results justify a substantial exact-cohort gap, but not path normalization,
timestamp freshness, or packet identity repair. Recompute freshness only from
a newly observed binding snapshot grouped by its admitted workspace revision;
do not select rows by global `MAX(observed_at)` or infer identity from
`file_path`. Both queries rolled back; no report or datastore writes occurred.

**Graph snapshot/run-owner readback (2026-10-04):** `atlas_graph_snapshots_v2`
contains two rows and both are `SUPERSEDED`; the table stores source/topology/
policy hashes but no explicit workspace or graph revision binding. The latest
completed `graphify_runs` record (`01a8d8fc-2507-4f39-868e-039039237b98`) names
the packet workspace key `sha256:e24bb971…` and 25,542 source files, but has
zero `graphify_files` rows linked by either `first_seen_run_id` or
`last_seen_run_id`. The latest run actually linked to a Graphify file
population is the 2026-09-05 run at workspace `sha256:e0dc2711…`; its 23,758
files have no `PROVEN` source-revision authority, and that workspace does not
match current packet workspace keys. A separate sealed graph-snapshot artifact
does exist for `repo:root` at workspace `sha256:e24bb971…`; its global manifest
declares graph revision `dff9006f…`, while the root shard records 48,339 nodes,
32,226 edges, `MATERIALIZED`, `replayMatches=true`, and `sealed=true`. This
does not qualify as the structural graph-output revision needed for packet
incidence: the inspected edge projection contains only `DERIVED_FROM` and
`CONTAINS` (no code-reference/call/import facts), and its Parquet edge bytes do
not match the declared legacy table hash. Preserve this as a sealed topology
snapshot, not as packet-incidence evidence. The run ledger and this snapshot
therefore still provide no admitted structural graph-output revision for
`HYPERRAG-LIVE-BINDING-01`.

**Workspace-binding hardening (2026-10-04):** the endpoint resolver now checks
each packet's `workspace_revision_key` against the frozen edge workspace at
both initial symbol/packet join and independent packet identity readback.
The shared Postgres lineage verifier also selects and checks
`workspace_revision_key` for both packet endpoints before resolving them;
missing or cross-workspace values fail closed. A fresh focused resolver,
materializer, and lineage run passes 12/12, including missing/stale workspace
rejection. The full `npm run check` was stopped after several minutes at about
4.7 GB process memory with no diagnostics; full Svelte/TypeScript validation
remains `UNVERIFIED`, not failed. This closes a code-level fail-closed gap
only; no live packet qualifies under the current mismatched revisions and
missing packet spans.

**Live extractor and projection-map probe (2026-10-04):** the running 8095
`/ast/chunk` endpoint returned HTTP 200 for
`sveltekit-frontend/src/lib/server/atlas/lineage/packet-incidence-lineage-v1.ts`.
The request source bytes were independently SHA-256 hashed and the response
echoed that token; extraction returned 56 chunks, 314 edges, 270 edges with
occurrence positions (471 positions), and zero diagnostics. This is a live
extractor result, not a graph/workspace admission receipt: the response echoes
the caller-supplied source revision, and no exact packet/symbol/workspace join
was performed. The updated structural adapter and projection-map suites pass
25/25 across four files. A repository search found no production caller of
`compileGraphifyStructuralIntelligence`; it is currently exercised by tests
only. Therefore the map builder is `CREATED_AND_FOCUSED_TESTED`, not wired to a
live Graphify/Parent Atlas producer, and the real incidence cohort remains
unproven.

- [x] HYPERRAG-LINEAGE-01 — freeze and test `PacketIncidenceLineageV1` as a
      deterministic derived record with schema-enforced
      `canonicalAuthority=false`. Focused validation on 2026-10-04 passed 24/24
      across six lineage, resolver, projection, and materializer suites; the
      candidate materializer performs no persistence. This closes the pure
      contract gate only, not live packet-incidence evidence or any canary-write
      gate.
- [ ] HYPERRAG-LINEAGE-02 — identify and admit exactly one existing Graphify
      projection stage as the packet-incidence producer. Current live census
      has zero `graphify_edges`; writer ownership remains unresolved. A
      read-only source census across TypeScript, JavaScript, MJS, Python, Go,
      and SQL found no `INSERT`/upsert producer for `graphify_edges`. The
      existing `graphify-symbol-writer-v1.ts` persists symbols only; its GSP-5
      edge path is planned, not implemented. The manual SQL file defines the
      table but is not a producer. Do not designate Graphify merely because
      its name or schema is present. Model the edge gate as `ELIGIBLE`,
      `BLOCKED`, or `REJECTED`: `ELIGIBLE` requires an existing artifact,
      exact snapshot binding, revision receipt, and passing bounded endpoint
      replay; `BLOCKED` means the artifact/receipt/cohort is unavailable;
      `REJECTED` means an artifact exists but fails revision or endpoint
      qualification. With the current `graphify_edges=0` census, endpoint
      resolution, both-endpoint binding, workspace/graph qualification, and
      incidence coverage are `NOT_MEASURABLE`, not zero and not evidence that
      HyperRAG is empty. Do not add revision columns until the intended role of
      `graphify_edges` (admitted edge history vs. legacy/projection table) is
      established; external receipt/registry binding may be the correct owner.
      Owner decision: no qualifying existing artifact was recovered, so this
      gate is `BLOCKED` pending explicit authorization to produce a new
      exact-snapshot cohort. Do not widen historical search or produce it by
      refreshing Graphify without that authorization.
      **Clarification (2026-10-17):** `graphify-edge-replay-identity-v1.ts`
      now provides a pure deterministic semantic edge key, evidence-set
      checksum, and fail-closed replay plan. This does not change the blocked
      status: the key is not persisted, the current `graphify_edges` schema has
      no unique semantic-key arbiter or workspace/graph/target-revision binding,
      and no edge writer/readback owner exists. The source-bound
      `GraphifyEdgeProjectionCandidateV1` → packet-incidence materializer is the
      existing candidate path; do not route it through the empty legacy
      `atlas_structural_reference_resolutions` table. Any additive DDL/writer
      requires owner review and a separately authorized exact-snapshot cohort.
      The pure replay key now includes `workspaceId` in addition to workspace
      and graph revisions, preventing otherwise-identical symbol paths in
      separate repositories from sharing a key; focused fixture coverage was
      added. This remains contract code only, not live persistence evidence.
      **Fresh live census (2026-10-17):** in a verified PostgreSQL
      `BEGIN READ ONLY` transaction, `graphify_edges=0`,
      `atlas_ontology_tuples=0`, `atlas_ontology_linked_tuples=0`,
      `atlas_graph_relation_events_v2=0`, and
      `atlas_graph_relation_participants_v2=0`. The 62,802 existing
      `atlas_hyperedges` remain the separate binary taxonomy cohort.
      `atlas_graph_snapshots_v2` has two rows and both are `SUPERSEDED`;
      `atlas_graph_edges_v2` has 224,764 rows, but none belong to a currently
      validated snapshot. This confirms there is no live source graph cohort
      for a persistence writer or retrieval fanout to consume. No writes ran.
- [ ] HYPERRAG-LINEAGE-03 — resolve both structural edge endpoints to exact
      canonical packet identity using revision-qualified identity evidence.
      No path/fuzzy/semantic/taxonomy identity fallback is allowed. A live
      298-fact same-source extraction cohort now has exact source spans, but
      no facts have yet been joined to two exact canonical packet endpoints:
      although 15,985 live file/packet pairs match `code_source_revision`, the
      joined packet rows lack byte spans and no matching workspace revision key
      exists in the live Graphify/packet join. The sealed root topology snapshot
      is workspace-bound but contains only `DERIVED_FROM`/`CONTAINS` edges, not
      structural reference facts. The 35,171 candidates through chunk lineage remain ineligible
      because `codebase_chunk_index` lacks its own exact revision binding. The
      endpoint resolver now rejects packet workspace-revision drift on both
      initial join and independent readback; this is focused-test evidence, not
      a live admitted endpoint pair. No facts are bound to a sealed graph-output
      structural-edge revision; the existing sealed root snapshot is topology
      only and cannot supply incidence edges.
- [ ] HYPERRAG-LINEAGE-04 — bind packet, neighbor, source, workspace, and graph
      revisions from one frozen snapshot. A `source_manifest_digest` alone is
      not proof of the graph-output revision; never substitute current `HEAD`.
- [ ] HYPERRAG-LIVE-BINDING-01 — find and run a bounded live cohort of 1–5
      files with exact `graphify_files.code_source_revision`, symbol spans,
      packet identity/source revision/span, matching packet and file workspace
      revision keys, and one admitted graph snapshot. Run the live 8095 extractor
      and build `PacketIncidenceLineageV1` in memory; require at least one fully
      qualified edge with non-empty evidence refs and `writesPerformed=false`.
      Current read-only census result is `NO_REVISION_QUALIFIED_LIVE_SOURCE_COHORT`:
      15,985 source-revision matches but zero packet span matches, zero exact
      workspace-revision matches in the live Graphify/packet join, and no
      admitted structural-edge snapshot. The sealed root topology artifact is
      workspace-bound but contains no structural reference edges. Do not run
      `graphify:daily` or write incidence rows to manufacture this cohort.
- [ ] HYPERRAG-LINEAGE-05 — require non-empty, source-grounded `evidenceRefs`
      for each endpoint relation; empty or guessed evidence rejects the edge.
- [ ] HYPERRAG-LINEAGE-06 — calculate and independently recompute deterministic
      `inputChecksum` and `lineageChecksum` over canonical serialization.
- [ ] HYPERRAG-LINEAGE-07 — only after the prior gates and separate write
      authorization, persist a bounded 20–100 row canary. No schema apply or
      canary write is authorized by this ledger update. A working-tree draft
      exists at
      `sveltekit-frontend/src/lib/server/atlas/indexing/graphify-packet-incidence-writer-v1.ts`,
      but it has no discovered caller or focused writer spec. Its `apply=true`
      plus non-empty string `authorizationRef` is not an independently
      verified authorization receipt. Treat it as an unadmitted code candidate;
      do not invoke it or apply its migration until a separately reviewed,
      snapshot/checksum-bound authorization and writer tests exist.
- [ ] HYPERRAG-LINEAGE-08 — independently read back every canary row and verify
      both packet identities, all revisions, evidence refs, and checksums.
- [ ] HYPERRAG-LINEAGE-09 — prove production HyperRAG consumes only those
      exact-revision incidence rows. The strict reader and composition point
      exist, but no non-test production caller was found; the live ACE Neo4j
      traversal is a separate, non-equivalent path. No packet incidence is read.
- [ ] MULTIHOP-FILL-01 — run the first real bounded packet→packet→packet
      expansion only after exact-revision incidence readback succeeds.

**Independent convergence contracts (do not imply HyperRAG admission):**
- [ ] STRUCTURAL-EDGE-CONTRACT-01 — freeze `StructuralEdgeV1` before any
      producer run: typed edge kind; exact source and target canonical IDs;
      source and target source revisions; workspace and graph revisions;
      grounded evidence ref; producer revision; deterministic edge identity
      and checksum. Decide whether `graphify_edges` is admitted history,
      projection, or legacy storage before any DDL; missing revision columns do
      not authorize a schema change.
- [ ] CANDIDATE-FEATURE-CONVERGENCE-01 — consolidate on the existing
      revision-bound `CandidateFeatureMatrixV1` envelope and
      `CandidateOrdinalMapV1` identity bindings. Freeze the feature-name/order
      checksum and candidate-to-row crosswalk for semantic, lexical, BFS,
      PageRank/PPR, Leiden, domain, error, and smoke features. Keep unavailable
      HyperRAG features `null` with an unavailable reason, never zero. Distinguish
      this packet-candidate matrix from `RetrievalCandidateFeatureMatrixV1`
      (`[C,25]` ephemeral projection) and the tool-scoped neural-routing matrix;
      neither is a substitute identity or a second canonical owner. Resolve
      how an unavailable graph revision is represented without inventing one.
      Partial contract implementation: the existing pipeline-stage envelope
      now freezes the ordered 11-feature vocabulary, validates its checksum,
      column count and availability-mask alignment, and requires a reason for
      every unavailable feature. Graph and representation revisions may be
      null only with explicit unavailable reasons. Focused schema tests pass;
      live retrieval consumption remains unproven.
      Crosswalk slice: the same owner now validates a contiguous,
      checksum-qualified CandidateOrdinalMap and builds a deterministic
      candidateOrdinal-to-rowOrdinal binding (equal ordinals only because the
      map contract enforces the ordered contiguous sequence). The ordered
      binding checksum is carried by the matrix envelope. Focused tests cover
      identity order, checksum replay, duplicate row rejection, row-count and
      workspace-revision mismatch. The fixture uses the existing canonical
      candidate and ordinal-map materializers rather than hand-assigned matrix
      row identities.
      Receipt slice: matrixRevision now binds the vocabulary checksum,
      row-binding checksum, workspace/candidate/ordinal-map identity,
      graph/representation revisions or explicit unavailable reasons, and
      payload checksum. The non-authoritative receipt builder cross-checks
      matrix and crosswalk row counts, revisions, and checksums. A 2-row ×
      11-column fixture verifies semantic/graph/HyperRAG unavailability is
      represented with null values and reasons, then serializes and reads back
      the full artifact with identical row identities and checksums; tampered
      payload is rejected. This is fixture-only, in-memory JSON proof: durable
      storage readback, independent external receipt verification, and live
      retrieval consumption remain open.
- [ ] S-GRAPH-SEARCH-ALIGNMENT-01 — extend the existing
      `SGraphSearchPlanV1`/`SGraphSearchReceiptV1` owner rather than adding a
      parallel `GraphSearchRequestV1`. Freeze multi-seed input, allowed edge
      kinds, graph revision, and depth/node/cost budgets; keep current
      single-source BFS/UCS/greedy/beam/A* semantics compatible. PageRank, PPR,
      and Leiden remain separate feature/traversal executors. Keep any
      `CandidateExpansionForestV1` request-local and non-authoritative.
      Progress (2026-10-07): the existing single-source plan now requires a
      unique edge-kind allowlist and a finite path-cost ceiling; receipts bind
      both, and searches distinguish `PATH_COST_LIMIT_REACHED` from graph
      unreachability. The plan accepts one legacy seed or a unique multi-seed
      set, sorts seeds before traversal, and returns the normalized seed set in
      the receipt. Focused fixture suite passes 14/14. Live admitted-graph
      execution and production caller/readback remain unproven; this gate stays
      open.
- [ ] AST-GREP-CANDIDATE-REFINE-01 — reuse `makeAstHandlerV1` and the existing
      ast-grep extractor as a lexical-dependent candidate-refinement node.
      Progress (2026-10-07, fixture only): added `AST_STRUCTURAL_REFINE` as a
      distinct DAG node that requires and depends on `LEXICAL`; symbol-query
      stage selection includes it. `makeAstHandlerV1` consumes lexical file
      candidates, resolves exact source/workspace/source revisions, validates
      extracted candidate lineage and producer revision, bounds spans against
      the exact UTF-8 source bytes, and emits span checksums with
      `canonicalAuthority=false` and no lane vote. Focused handlers/DAG/routing
      tests pass 63/63. This proves only the pure handler and DAG fixture:
      production handler registration/composition, canonical tree/symbol join,
      live source revision resolution, and runtime pruning/annotation remain
      unproven. No canonical edges, task changes, or source mutations are
      produced by this contract.
- [ ] DERIVED-SIMILARITY-GRAPH-01 — keep KNN/cuVS-derived
      `SEMANTIC_NEIGHBOR`, `SIMILAR_TOPOLOGY`, and `SAME_CLUSTER` relations in a
      separately revisioned derived graph. Bind representation/feature and
      candidate snapshot checksums; do not label them structural facts, add an
      independent retrieval vote, or promote them as `StructuralEdgeV1`.

**Current state:** contract/resolver/reader paths have source and focused-test
coverage; production incidence writer `UNRESOLVED`; live packet incidence
`ABSENT`; taxonomy hyperedges `NOT VALID PACKET INCIDENCE`; `MULTIHOP-FILL-01`
`BLOCKED`. Existing PF13 evidence (27/27 mocked/code tests) proves bounded
Neo4j adapter behavior only, not this PostgreSQL packet-incidence path.

**Owner recheck (2026-10-06):** the current source tree still has a pure
`projectGraphifyEdgeToPacketIncidenceV1` adapter and a candidate-only
`materializeGraphifyPacketIncidenceCandidateV1`, but no non-test caller of the
materializer was found. The `persistGraphifyPacketIncidenceCanaryV1` function
is a separate Postgres writer, not a Graphify structural-edge producer; its
`apply=true` path remains unrun and is not authorization. A fresh source search
found no production `graphify_edges` insert/upsert owner. Thus HYPERRAG-02
remains unresolved, and the existing projection functions do not justify a
live incidence claim or canary.

**Packet-identity mapping / domain-classification boundary (2026-10-06):**
there is no safe function or script that retroactively matches the current
taxonomy `atlas_hyperedges` cohort to packet identities. Two exact-resolution
owners exist for future, evidence-bearing candidates:
`resolveGraphifyPacketIncidenceEndpointsV1()` in
`sveltekit-frontend/src/lib/server/atlas/indexing/graphify-packet-incidence-endpoint-resolver-v1.ts`
joins stable Graphify symbols through exact source revision and byte-span
containment to packet rows, then delegates canonical packet-key resolution to
`resolveIncidenceEndpointsV1()` in
`sveltekit-frontend/src/lib/server/atlas/lineage/packet-incidence-endpoint-resolver-v1.ts`.
They require exact workspace/source bindings and unique endpoints; they do not
perform fuzzy matching or repair missing bindings. `persistHyperedges()` in
`sveltekit-frontend/src/lib/server/atlas/kag-hyperedge-postgres.ts` only carries
an explicitly supplied packet key (including explicit `packet:` evidence-ref
mapping in its row mapper); it is persistence, not a matcher. The historical
`scripts/atlas/populate-hyperedges-from-taxonomy-edges-v1.mts` bridges taxonomy
relations only and must not be repurposed for packet incidence.

Domain classification is orthogonal: `classifyDomainTaxonomy()` in
`sveltekit-frontend/src/lib/server/atlas/domain-taxonomy.ts` may provide a
derived routing/topic feature, but a domain label, classifier score, taxonomy
node, or shared text is not a packet identity or an endpoint binding. Never
stamp `packet_key` onto those 62,802 taxonomy rows by domain, path, basename,
semantic similarity, or ordinal.

- [ ] HYPERRAG-MAP-01 — build a read-only diagnostic mapping receipt for
  candidate structural edges only. Require both source and target to resolve
  through the exact endpoint owner; record edge/source span, packet keys,
  canonical IDs, source/workspace/graph revisions, evidence refs, checksums,
  and per-endpoint status. Classify missing/ambiguous/stale/revisionless rows;
  do not mutate `atlas_hyperedges` or infer identity from classification.
- [ ] HYPERRAG-EDGE-OWNER-02 — close the upstream producer gap: identify or
  admit one structural-edge producer with deterministic edge identity,
  exact source byte spans, producer revision, current workspace/source
  revisions, graph snapshot binding, and a readback path. `graphify_edges`
  currently has no rows and no production insert/upsert owner was found.
- [ ] HYPERRAG-DOMAIN-CROSSWALK-01 — if domain/topic features are needed for
  retrieval or bounded DAG routing, join them as separately typed,
  revisioned features after canonical packet resolution. Preserve the
  classifier/taxonomy revision and evidence; do not use classification to
  create endpoints or qualify incidence.
- [ ] HYPERRAG-MAP-READBACK-03 — independently replay the diagnostic mapping
  over a frozen bounded cohort and verify endpoint uniqueness, source-span
  containment, identity/revision equality, evidence refs, and checksums before
  any separately authorized incidence canary. This is downstream of
  `HYPERRAG-EDGE-OWNER-02` and does not authorize writes.

**Search/graph algorithm ownership crosswalk (2026-10-06):** HyperGraphRAG
retrieval and incidence contracts are TypeScript in the SvelteKit Atlas
server; `retrieveHypergraphContextV1()` traverses typed n-ary relations with a
bounded deterministic breadth-first frontier and exact workspace/source
revision filtering. The related `expandAgenticHyperEdgeV1()` emits a bounded
star-shaped navigation projection from already-resolved n-ary members; it
does not replace the fact or admit packet incidence. Neither is live
production HyperGraphRAG evidence while the admitted packet-incidence cohort
is absent.

The existing `ContextForestV1` in `graph/context-forest.ts` is a deterministic
bounded CPU sampler: it walks breadth-first from ordinal roots and orders each
node's outgoing edges by score. It is not a global greedy-best-first query
search and its ordinals are execution coordinates, not canonical identity.
`subgraph-structural-multihop.ts` is a separate bounded Neo4j-oriented
structural expansion path; it must not be conflated with packet-incidence
HyperGraphRAG. A future request-scoped candidate expansion should reconcile
these existing owners, preserve per-seed ancestry/evidence and exact revisions,
and merge overlap only after canonical identity resolution; do not add a
parallel forest contract before that owner review.

Python owns the NetworkX reference graph algorithms: `services/topology-gpu/
graph_paths.py` uses `nx.pagerank` with query seeds for personalized PageRank,
BFS discovery when no explicit targets are supplied, and shortest/k-shortest
paths for explicit targets. The Python NetworkX/cuGraph parity scripts are
execution-parity oracles, not a live Atlas incidence source. Leiden/Louvain
are community-partitioning/routing-feature producers, not query-time evidence
search; Manhattan distance is a SOM-coordinate proximity feature, not a
structural edge or packet binding. All such scores/features may rank or bound
candidates only after exact candidate identity and snapshot lineage resolve;
none creates packet identity, a canonical relation, or an independent
retrieval vote. Required next proof remains a real revision-qualified
source/target edge pair, followed by bounded candidate expansion and
CandidateFeatureMatrix join; do not run graph refresh or synthesize an empty
incidence cohort to exercise these algorithms.

**Integration links:** `docs/atlas/parent-atlas-table-of-contents.md` is the
navigation entry for this tranche. Relevant owners are the packet-incidence
lineage contract, Graphify endpoint resolver, `domain-taxonomy.ts`, the
`kag-hyperedge-postgres.ts` persistence adapter, and the strict HyperRAG
reader. Keep three populations distinct: taxonomy relations, structural
Graphify edges, and packet incidence. The path to future integration is
structural-edge owner → exact two-endpoint resolver → diagnostic mapping and
independent readback → separately authorized incidence materialization →
strict-reader production wiring → bounded multihop canary.

**Live read-only census (2026-10-06):** inside an explicit PostgreSQL
`READ ONLY` transaction, `graphify_edges` exists with 0 rows,
`atlas_packet_incidence` is absent, `atlas_packets` has 61,718 rows, and
`graphify_files` has 26,014 rows. Therefore the current live diagnostic counts
are `EXTRACTED_EDGE_COUNT=0`, `SOURCE_ENDPOINT_BOUND=0`,
`TARGET_ENDPOINT_BOUND=0`, `BOTH_ENDPOINTS_BOUND=0`, and
`SNAPSHOT_QUALIFIED=0`; there is no persisted edge cohort to classify further.
An independent read-only recheck confirmed `transaction_read_only=on`, all
61,718 packet rows have a non-empty `packet_key`, but 45,567 lack
`workspace_revision_key`; all 62,802 `atlas_hyperedges` rows have a NULL/empty
`packet_key`. Thus taxonomy edges cannot fill packet incidence, and current
packet endpoint resolution also lacks a complete workspace-key population.
The transaction ended with `ROLLBACK`; no rows or schemas were changed. The
next safe action is to obtain an already-existing, exact-snapshot structural
edge input and a revision-qualified endpoint cohort for an in-memory
diagnostic, not to refresh Graphify, infer workspace keys, or create incidence
rows. `HYPERRAG-LINEAGE-02/03/04` remain blocked at the live-data boundary.

**Fresh live n-ary/tuple census (2026-10-06; PostgreSQL `READ ONLY`,
`ROLLBACK`):** `atlas_hyperedges` and `atlas_hyperedge_members` are present with
62,802 edges / 125,604 members; every edge has arity exactly 2, and the only
predicates are `CONCEPT_PART_OF` and `CONCEPT_BROADER_THAN`. All 62,802
hyperedges have `packet_key` NULL/empty. Their rows carry the historical
`taxonomy-edges-v1-2026-05-08` graph revision and `git:0084288f26` workspace
revision; current binding is unproven. Both `atlas_ontology_tuples` and
`atlas_ontology_linked_tuples` exist with zero rows. The expected packet,
participant, evidence, and revision columns exist in the schemas, so the
immediate gap is not a missing Python dictionary/key-value format or missing
table columns: it is grounded packet-linked fact production, exact identity
binding, and current revision-qualified population. Read-only diagnostic
output: `.tmp/goal-workboard-refresh/hypergraph-census.json` (ignored local
artifact; no durable report write).

**Implementation boundary and integration links (2026-10-06):** the existing
`resolveGraphifyPacketIncidenceEndpointsV1()` is the only discovered exact
endpoint bridge relevant to HyperGraphRAG. It accepts a current
`GraphifyEdgeProjectionCandidateV1` plus a verified `GraphRevisionSnapshotV1`,
joins each stable symbol to a packet by exact source ref, code/source revision,
byte-span containment, and workspace revision, then calls the existing
canonical packet identity resolver and readback. It cannot map the current
taxonomy `atlas_hyperedges` population: those rows contain neither Graphify
stable-symbol endpoints nor packet-bound source spans, and their recorded
snapshot revisions are historical. `resolveIncidenceEndpointsV1()` only
qualifies already-known packet keys; it does not infer them from an edge.
`persistHyperedges()` and `populate-hyperedges-from-taxonomy-edges-v1.mts`
are writers/mappers for supplied taxonomy relations, not packet matchers.

Therefore the missing implementation is not a generic key/value dictionary,
classification fanout, or SQL migration. It is an upstream current-revision
structural-edge producer, followed by a read-only candidate mapping receipt
that consumes that producer's stable endpoint identities and exact spans. The
receipt must preserve input edge ID/checksum, endpoint stable-symbol keys,
source ref/span, packet keys and resolved canonical IDs, source/workspace/graph
revisions, producer revision, evidence refs, and per-endpoint resolution
status; ambiguous, missing, stale, or revisionless endpoints remain rejected
or unqualified. Only a separate later gate can promote a qualified receipt to
packet incidence. Domain classification (`classifyDomainTaxonomy()`) may add a
revisioned routing feature after identity resolution, but must not participate
in endpoint matching or incidence qualification.

**Further-integration dependency links:**
`code/source bytes → 8095 CST/AST structural observations → admitted current
Graphify edge producer → exact endpoint resolver → HYPERRAG-MAP-01 diagnostic
receipt → HYPERRAG-MAP-READBACK-03 → separately authorized incidence writer →
strict HyperRAG reader → bounded multihop canary`. In parallel,
`query/domain classification → typed FeaturePacket/QueryAnalysis → bounded
RetrievalParameterPlan/ContextDagPlan` is a routing branch only; it joins the
packet/evidence path after canonical resolution. This aligns the existing
taxonomy, ontology-linked-tuple, packet-incidence, parameter-fetching, ACE and
ContextManifest owners without treating a tuple table, feature map, ordinal,
database index, cache key, or GPU coordinate as identity. PostgreSQL AIO,
bitmap, GIN/FTS/trigram, and pgvector remain planner/query execution choices;
they do not supply missing edge endpoints or lineage. No new table, schema,
classifier, or persistent relation is proposed by this mapping note.

**Implementation-language and retrieval boundary:** the Graphify/Atlas
coordinator, endpoint resolution, packet-incidence contracts, domain taxonomy,
and ontology tuple contracts are TypeScript in the SvelteKit server. Corpus
and audit runners are Node `.mjs`/`.mts`; RAPIDS/cuVS/cuGraph execution is a
separate Python sidecar; Go Retrieval is another executor. These are not yet
one concurrent GPU-backed Graphify indexing pipeline. PostgreSQL trigram
similarity exists in separate lexical/RAG helpers, but it is not the domain
classifier and does not establish query-classification accuracy. No
held-out near-exact/user-query evaluation was produced by this census; do not
claim the classifier is 50% or 100% complete from component presence alone.

**Prior 419-edge claim reconciliation (2026-10-06):** the supplied note reports
419 spanned edges and 40/40 local `DEFINES` resolutions, but no matching
revision-bound edge artifact or per-edge receipt was found in the current
workspace. The checked-in `current-structural-edge-artifact-plan-v2.json` is a
different, older run (2026-09-13; `selectedSourceCount=0`, `edgeCount=0`) and
cannot substantiate or contradict that separate claim. Treat `419` and `40/40`
as `NOT VERIFIED` until the exact input artifact, snapshot/source revisions,
edge IDs/types, both endpoint results, and the resolution receipt are recovered.
Do not rerun the existing planner/resolver scripts as-is: they overwrite
tracked reports, and the current DB has no persisted Graphify edge rows. Once
the artifact is available, first replay a bounded set (5 each of `DEFINES`,
`IMPORTS`, `REFERENCES`, and `CALLS` when present) through the existing exact
endpoint resolver; classify local-definition success separately from
cross-file target resolution. Do not patch the extractor absent evidence that
its endpoint payload is insufficient.

**Local edge artifact follow-up (2026-10-06; read-only DuckDB over saved
Parquet):** `docs/reports/current-structural-graph-artifact-v2/manifest.json`
describes a non-production derived artifact with 2,545 nodes and 1,334 edges,
workspace revision `sha256:55edaaadab0cef724593287c7c908dad6cdc1b25039a752a6b5dab2c0c44fac9`,
`candidateSnapshotRevision=null`, `ordinalMapChecksum=null`, and
`canonicalAuthority=false`; this does not match the admitted workspace
revision `sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7caa9ea62b9acc`.
The edge Parquet schema is only `(src_gpu_node_id, dst_gpu_node_id, edge_type,
weight)` and all 1,334 rows are `DEFINES`. Both numeric endpoints resolve to
nodes inside this same artifact for all 1,334 edges, but these are local GPU
coordinates, not canonical identities. All 2,545 node rows have source ref,
source revision, and workspace revision; zero have packet keys. Therefore the
artifact is a usable historical structural diagnostic, not a packet-identity
mapping source and not a current HyperRAG cohort. Do not translate its integer
`packet_key` storage field or GPU node IDs into current packet identity.

**Matcher/owner conclusion:** no existing function was found that assigns
canonical packet identity to arbitrary `atlas_hyperedges` rows. The existing
`resolveGraphifyPacketIncidenceEndpointsV1()` accepts a revision-bound
`GraphifyEdgeProjectionCandidateV1` and exact graph snapshot, resolves both
symbol endpoints through source/span/workspace joins, then delegates packet
resolution to `resolveIncidenceEndpointsV1()`. The incidence materializer
reuses that resolver; it is not a taxonomy-hyperedge matcher. The generic
`materializeApiContractObservationAsHyperedgeV1()` derives hyperedges from a
grounded API observation and does not recover missing packet identity from
existing rows. Domain classification is the existing
`classifyDomainTaxonomy()` owner (`parent-atlas-domain-taxonomy-v1`); it may add
a separately revisioned routing feature only after packet resolution and must
never be used to infer or backfill an endpoint. Safe resolution is therefore:
exact structural input + compatible admitted snapshot → existing two-endpoint
resolver → diagnostic mapping/readback; taxonomy rows without explicit
packet-bound evidence remain unmapped/rejected. If no exact evidence exists,
keep packet identity null and report `PACKET_IDENTITY_UNRESOLVED` rather than
fuzzy joining by domain, path, basename, text, ordinal, or GPU coordinate.

**Sequenced downstream owner (Workboard supersession):** do not add another
supersession contract or service. The existing owner is
`scripts/atlas/lib/openspec-report-manifest-v1.mjs`:
`buildSupersessionLinkV1()` validates reviewed predecessor/successor task and
file revisions, task coordinates, workspace head, task-population revision,
evidence refs, reviewer/time, and checksum; `buildTaskTriageCorpusV1()` accepts
only verified links. The owner’s existing tests and implementation are recorded
in `openspec/changes/parent-atlas-openspec-task-triage-pipeline/tasks.md`.
That ledger reports no current reviewed successor receipt, zero confirmed
supersessions, and no suppression/archive action. Its checked-in corpus report
is historical, so do not treat those counts as a fresh census. A fresh isolated
TaskCard → report-manifest → triage replay was subsequently written/read back
under ignored `.tmp/goal-workboard-refresh/`; current counts and checksums are
recorded in the linked task-triage ledger. It supplied zero reviewed links, so
the absence of confirmed supersessions is not a review result. Next safe gate:
review exact predecessor/successor evidence against that frozen task-population
revision, then independently replay with only those reviewed receipts. Keep
semantic/text matches as review candidates and do not modify Markdown task
state. This gate follows the HyperRAG lineage diagnostic but does not depend on
incidence writes.

**Fresh schema/ownership census (2026-10-06; PostgreSQL `READ ONLY`):**
`graphify_edges` endpoints are `subject_symbol_id` and `object_symbol_id`,
both foreign-keyed to `graphify_symbols.symbol_id`. Each symbol binds to
`graphify_files.file_id` and carries byte spans; the file carries
`source_ref`, `code_source_revision`, `workspace_revision`, and
`source_revision_authority`. `graphify_edges` itself has no packet key or
canonical endpoint ID. This confirms the required derivation path is
`edge → symbol → file → exact packet/source/workspace binding`; the final
packet bridge and snapshot-qualified structural edge cohort remain unproven.
The same read-only transaction re-confirmed 0 edges, 61,718 packets, 26,014
Graphify files, and no `atlas_packet_incidence` relation, then rolled back.
Because the edge population is empty, endpoint resolution/rejection counts
remain not measurable; zero is not evidence that the resolver works. No
report file, schema, service, or datastore state was changed.

**Enrichment diagnostic workspace-owner correction (2026-10-06; PostgreSQL
`REPEATABLE READ READ ONLY`):** `audit-enrichment-lineage-gates-v1.mjs` now
requires an explicit `--binding-repo-id` and derives qualified workspace/source
revisions only from exact `atlas_workspace_source_bindings` rows (source ref,
workspace revision, source revision, content digest, binding checksum, and
producer revision). `atlas_packets.workspace_revision_key` is reported only
as a mirror comparison, not workspace authority. On existing execution
`74d50c86-8194-45ea-8c3d-61aab737ef83` / workspace
`sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc`,
all 24,456/24,456 cohort sources matched exact bindings with zero conflicts;
only 16,151/24,456 had exact-source packet rows. The packet/chunk lineage
join returned 127,845 rows with physical chunk and evidence refs, but the
chunk-index mirror had 0 exact source-revision rows, 0 workspace-revision
rows, and 116,743/116,743 semantic vectors without representation revision.
The semantic registry remains `CANDIDATE / UNVERIFIED`; all outputs are
diagnostic-only and persistence remains unauthorized. No report file or
database state was written. A focused static regression guards the binding
owner and prevents packet workspace keys from becoming qualification predicates.

**Fresh endpoint-bridge coverage (2026-10-06; PostgreSQL `READ ONLY`):**
`graphify_symbols` has 73,309 rows, all with valid byte spans, across 10,734
files. An exact raw `graphify_files.source_ref` + `code_source_revision` to
`atlas_packets.source_ref` + `source_revision` join produces 15,985
file/packet pairs, but zero packet rows have byte spans; zero joined Graphify
files have `source_revision_authority='PROVEN'`; and zero pairs share the
Graphify file and packet `workspace_revision` keys. A separate exact join to
`atlas_workspace_source_bindings` for `repo_id='deeds-web-app'` found zero
files matching workspace revision, source ref, and code-source revision.
Current source-binding workspaces are `sha256:e24bb971…`, `sha256:322ed1a6…`,
and `sha256:55edaaad…`; live Graphify files are concentrated at
`sha256:e0dc2711…` and `sha256:7a95c084…`, with 32 rows across five smaller
workspace groups and 44 rows without a workspace revision. Thus byte-span
extraction exists in the symbol inventory, but no
current packet endpoint cohort can pass workspace/source authority. Both
queries ran in `READ ONLY` transactions and rolled back. No refresh, stamping,
or write was performed.

**Admitted-snapshot binding recheck (2026-10-06; read-only):** the existing
snapshot-binding auditor independently read back the admitted workspace
`sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc`
against 25,542 source files with exact byte membership. Of 34 completed
Graphify executions, two match that exact workspace and source membership;
execution `74d50c86-8194-45ea-8c3d-61aab737ef83` is authority-selected, and
`0dba1c0d-2cf7-4f35-a61b-c77956f60d3d` is a second exact non-selected run.
This resolves whether an admitted-snapshot execution exists, but does not
supply an edge artifact: the current `graphify_edges` census remains empty,
this audit binds no graph revision, and no packet-incidence table exists. The
detailed report was written only to
`.tmp/active-goal-20261006/graphify-snapshot-binding.json`; database and
Graphify state were not changed. Next, locate an already-produced edge
artifact bound to this admitted snapshot; do not rerun Graphify or promote the
snapshot as part of this diagnostic.

**Local edge-artifact compatibility search (2026-10-06; read-only):** the
populated `docs/reports/current-structural-graph-artifact-v2/manifest.json`
contains 1,334 derived edges, but its workspace revision is
`sha256:55edaaadab0cef724593287c7c908dad6cdc1b25039a752a6b5dab2c0c44fac9`,
not the admitted `sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc`;
it also has no candidate snapshot or ordinal-map binding and explicitly sets
`canonicalAuthority=false`. The separate current structural edge plan is
incomplete with zero edges and a different workspace candidate. The old
snapshot-bound nominations use workspace `sha256:322ed1a6...`, likewise not
the admitted revision. These artifacts are rejected as inputs to the exact
edge trace; matching filenames or graph concepts do not establish snapshot
lineage. No compatible local edge artifact was found in the inspected
structural artifact set. The live edge census remains zero; no writes or
refresh occurred.

**Fresh current-source authority rerun (2026-10-06; stdout-only, PostgreSQL
`REPEATABLE READ READ ONLY`, rollback):** the admitted revision
`sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc`
still independently qualifies 25,542/25,542 sealed source members and
matches its membership checksum. The live working tree nevertheless reports
23,610 exact, 838 changed, 1,086 nested-repository exclusions, and 8
unavailable sources (`DRIFT_PRESENT`, 1,932 total drift observations).
Registry coverage is 24,456 exact and 1,086 absent. The audit therefore proves
the immutable admitted source set, not that it is the current working-tree
revision; do not label the older admitted revision as current or use it to
qualify new structural edges. The new `--stdout-only` mode prevented the
versioned and mutable report writes. No Graphify execution, edge artifact,
datastore/cache write, or service action was performed.

**Current source-selection plan check (2026-10-06; filesystem read-only):**
`docs/reports/current-source-graphify-batch-plan-v1.json` is dated
`2026-09-17T17:30:10.558Z`, contains only five selected records, and names the
admitted workspace revision `sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc`.
Its own classification counts are `currentGraphifyExact=0`,
`graphifyRevisionOrContentMismatch=4`, and `missingGraphifySource=1`. This
does not provide a current edge input for the structural planner; do not call
the sidecar or regenerate the plan from this zero-eligible cohort. A refreshed
source-selection/Graphify observation would require its own explicit gate.
No report, Graphify artifact, or database state was changed.

**Five-question HyperRAG edge-denominator recheck (2026-10-06; PostgreSQL
`REPEATABLE READ READ ONLY`, explicit rollback):** the live relation counts are
`graphify_edges=0`, `graphify_symbols=73,309`, `graphify_files=26,014`,
`atlas_hyperedges=62,802`, and `atlas_hyperedge_members=125,604`.
`graphify_executions` has 34 `COMPLETED` and 2 `ABANDONED`; the authority table
contains one `LEGACY_IMPORTED` row. The current eligible exact-revision
structural-edge denominator is therefore 0. Separate gate results are:
`EXTRACTED_EDGE_COUNT=0`; `SOURCE_ENDPOINT_BOUND=NOT_MEASURABLE`;
`TARGET_ENDPOINT_BOUND=NOT_MEASURABLE`; `BOTH_ENDPOINTS_BOUND=0` eligible
rows; `SNAPSHOT_QUALIFIED=0` eligible rows. Endpoint resolution failure
classes are also `NOT_MEASURABLE`, not zero failures: there are no eligible
edge inputs to classify. Do not count the 62,802 existing taxonomy
hyperedges or the historical 1,334-edge local artifact as Graphify structural
edges. The artifact is workspace-mismatched and has no canonical packet IDs.
This recheck confirms the upstream edge-input blocker, not resolver success;
`HYPERRAG-MAP-01` remains open and must not be replaced with a synthetic empty
mapping receipt. No database, Graphify, or report writes were performed.

**Current edge-table recheck (2026-10-06 ~20:00 PDT; explicit
`REPEATABLE READ READ ONLY`, rollback):** a fresh connection to `legal_ai_db`
confirmed `transaction_read_only=on`; `public.graphify_edges` returned
`edge_rows=0`, `source_revision_rows=0`, `source_endpoint_rows=0`,
`target_endpoint_rows=0`, and `spanned_rows=0`. This is an exact current
readback of the edge-input relation, not a denominator for endpoint failures
or proof that HyperRAG returns no results through other paths. No database
state changed; HyperRAG lineage remains blocked on a qualified structural-edge
input.

**Execution-stage recheck (2026-10-06 ~20:00 PDT; separate explicit
`REPEATABLE READ READ ONLY` transaction):** executions
`74d50c86-8194-45ea-8c3d-61aab737ef83` and
`0dba1c0d-2cf7-4f35-a61b-c77956f60d3d` remain `COMPLETED` for workspace
revision `sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7caa9ea62b9acc`.
Both have only `OPEN`, `SOURCE_SELECTION`, and `INVENTORY` stage rows; neither
has parse/extraction/edge-emission evidence. Their inventory stage references
`docs/reports/graphify-daily-snapshot-native-open-v1.json`, which is absent
from the worktree; `graphify_edges` remains zero. `COMPLETED` therefore does
not mean structural edges were produced. No Graphify refresh or write occurred.

**Execution-stage readback (2026-10-06; PostgreSQL read-only):** the two
executions bound to the admitted workspace revision,
`74d50c86-8194-45ea-8c3d-61aab737ef83` (authority-selected) and
`0dba1c0d-2cf7-4f35-a61b-c77956f60d3d` (non-selected), both report lifecycle
status `COMPLETED` and exact workspace revision
`sha256:e24bb97187ea6394eeba457dd849915f570045b7a1867780fdc7aa9ea62b9acc`.
Their recorded stages are only `INVENTORY`, `OPEN`, and `SOURCE_SELECTION`;
there is no parse, extraction, or edge-emission stage in either execution.
The authority row is `LEGACY_IMPORTED`, so the selected marker is not evidence
of a newly admitted edge-producing execution. The inventory stage references
`docs/reports/graphify-daily-snapshot-native-open-v1.json`, which is absent
from the worktree. Consequently, `COMPLETED` proves completion of the recorded
wrapper stages only; it does not prove structural edge extraction or provide
an edge artifact to map. This corroborates the zero `graphify_edges` census:
`HYPERRAG-MAP-01` and `HYPERRAG-EDGE-OWNER-02` remain open. Do not rerun
Graphify, synthesize an empty mapping receipt, or infer an edge cohort from
symbols/files alone. No database, Graphify, or report writes were performed.

---

## PF13: Real Multi-Hop Graph Expansion (1h)

**Goal**: 1-2 hop neighbor traversal from ANN seed.

**Change**: Graph expansion only runs after dense_search results available.

**Acceptance**:
- [x] Graph expansion depends_on: dense_search
- [x] Returns 1-2 hop neighbors + edges

**Proof (2026-09-28; mocked Neo4j read boundary)**: `graph-retriever.ts`
now returns the actual path depth, relationship types, and ordered edge
endpoints returned by the bounded Neo4j query. Its test covers one- and
two-hop results and rejects malformed paths; invalid depth/candidate limits
fail closed before a session opens. SearchRuntime now selects only raw pre-fusion
`dense_768` candidates with explicit canonical identity; the adapter passes
that set to graph retrieval and skips graph expansion when the set is empty.
Tests exclude lexical/noncanonical candidates and verify adapter wiring. The
three focused suites passed 27/27. This is code/fixture proof only, not live
SearchRuntime or Neo4j execution evidence.

---

## PF14: Quarantine Fake Tricubic (30m)

**Goal**: Math correctness. Rename non-tricubic implementation.

**Change**: `tricubicSearch()` → `cubicKernelNeighborhoodExperimental()`

**Note**: Real tricubic interpolation deferred (requires 3D lattice + 64-sample neighborhood).

**Acceptance**:
- [x] Renamed in all callers to `cubicKernelNeighborhoodExperimental()`;
      the scalar weight helper is `cubicKernelWeightExperimental()`.
- [x] Governance: the CLI help, runtime label, and source comments identify
      this as an experimental, noncanonical neighborhood only. The existing
      `--tricube` flag and output behavior are preserved; real 3D lattice
      interpolation remains deferred.

---

## Validation Gates (All Tasks)

After each PF, run:
```bash
npm run atlas:pass-fabric:validate:pfN
```

Expected:
- G1: claimBatch throughput 2-4× baseline
- G2: Polling latency <100ms (pg_notify wake)
- G3: Corpus re-run skips 99%+ packets
- G4: CPU worker cores active
- G5: Valkey no single-key ops
- G6: Tool executor respects parallelism + DAG
- G7: E2E throughput increases

---

## E2E Validation (Final)

```bash
npm run atlas:corpus:pass-fabric:e2e
```

Expects:
- 58K packets → all passes complete
- Re-run same corpus → 99% skip (incremental eligibility)
- Total time reduced 2-4× vs baseline

---

## Lexical pass writer (2026-09-07)

The first lexical slice is a pure, read-only derivation under the existing
analysis owner. It does not write `feature_lexical_facts`, register a worker,
or promote taxonomy/domain meaning. The existing DB extractors remain outside
this slice until their input identity and pass-receipt adapter are proven.

- [x] LEXICAL-PASS-WRITER-01A — add `LexicalFeatureRegistryV1` with exact
  `sourceRef`, `sourceRevision`, `workspaceRevision`, content checksum, and
  extractor revision; emit identifiers, literals, normalized terms, symbol
  terms, and token statistics without datastore/queue access.
- [x] LEXICAL-PASS-WRITER-01B — prove deterministic ordering, UTF-8 content
  hashing, comment exclusion, literal capture, empty input, and revision
  changes with focused tests.
- [x] LEXICAL-PASS-WRITER-01C — add a pure pass-fabric adapter that maps the pure
  result to the existing `analysis_pass_results` receipt contract; require
  packet identity and both source/pass revisions before any future write.
- [ ] LEXICAL-PASS-WRITER-01D — run bounded live readback/idempotency proof
  before enabling the opt-in worker or admitting `feature_lexical_facts` materialization.
- [x] LEXICAL-PASS-WRITER-01D-PRECHECK — prove repeated adapter construction
  produces the same ledger identity and payload without a database write.
- [x] LEXICAL-PASS-WRITER-01C-IDEMPOTENCY — register `lexical_features` as a
  deterministic pass so the existing ledger can reuse the logical result on
  duplicate delivery once live admission is authorized.

### Lexical worker integration — 2026-09-07

- [x] Add `lexical-pass-executor-v1.ts`: resolve packet aliases using the existing
  canonical resolver, independently load `atlas_packets`, require the exact
  source path, content checksum, and numeric workspace revision, then extract.
- [x] Harden the pure adapter: verify its payload checksum and identity strings;
  include workspace, source, language, and extractor revision in the input hash.
- [x] Wire `lexical_feature_registry` into the existing job worker behind
  `ATLAS_LEXICAL_PASS_ENABLED=true` (read at worker module startup). Persist only
  through `recordAnalysisPassResult`, independently read the row by ID, and skip
  the worker's generic second ledger write. The existing `enqueueJob` accepts
  `jobType: 'lexical_feature_registry'` and the source fields in `result`.
- [x] Test the persisted queue-envelope handoff, canonical alias resolution,
  sequential fixture reuse, cross-workspace identity separation, corrupt
  payload/readback, missing ledger, and UTF-8 input bounds.
- [ ] Replay a bounded whole-source JS/TS fixture against the actual PostgreSQL
  writer and worker; independently verify job completion and ledger reuse before
  enabling this stage for production jobs. No worker was started or job enqueued
  by this implementation turn.
- [ ] Prove concurrent duplicate delivery separately: the generic ledger currently
  does select-then-insert, and per-process concurrency 1 is not a global uniqueness
  guarantee. Sequential in-memory fixture reuse does not close this gate.
- [ ] Add authoritative source adapters for chunk/git-revision formats and broader
  language coverage before accepting those jobs. This first executor accepts at
  most 256 KiB UTF-8, JS/TS, `sourceRevision: sha256:<content hash>`, and the stored
  numeric workspace revision serialized as a string. Its heuristic lexical terms
  are derived observations, not AST facts, BM25 relevance, ontology promotion,
  a new retrieval vote, or an embedding input policy.

Report: `docs/reports/lexical-pass-writer-v1.json`. Live PostgreSQL replay,
downstream lexical materialization, and ACE admission remain open; no migration,
Qdrant projection, model call, or cache write was performed.

Validation: 24/24 tests across extractor (6), adapter (8), executor (10).
Root OpenSpec strict validation and targeted diff checks pass. Compiler analysis
of the five implementation entrypoints reports zero diagnostics in those files;
one dependency error remains in `cache-keys.ts:663` (`admission.reason`, TS2339).
This is not a repository-wide typecheck pass. The worker gate type now uses the
existing `entityGate` type rather than an unavailable `p-limit.default` type export.

Related blockers remain separate: the repository currently has conflicting
`title_id` generator/regex contracts, so `TITLE-ID-SEMANTIC-GROUPING-WRITER-01`
requires its own reconciliation and is not closed by the lexical writer.

### GRAPH-CPU-GPU-PARITY: nx-cugraph added as an execution mode, not a new harness (2026-09-07)

Cross-reference, not part of this change's own scope — recorded here only because it directly
answers a duplication-prevention question raised against this file's PageRank/NetworkX↔cuGraph
material above. A separate conversation proposed building new `GRAPH-CPU-GPU-PARITY-01/02/03`
gates around NetworkX-vs-cuGraph parity for BFS/PageRank/Louvain. That parity oracle **already
exists and is already proven** in this repo two ways: `python/atlas_compute/gpu_mini_fabric/`
(small synthetic fixture, `GRAPH-PAGERANK-01/02`, `rankCorrelation: 0.99992`) and
`python/graph_snapshot_parity_networkx_oracle.py` / `graph_snapshot_parity_cugraph_oracle.py`
(production-scale, 162,234 nodes, `pagerankCorrelation: 1`, `louvainCommunityAgreement: 1`, see
CLAUDE.md's "NetworkX vs. Neo4j" correction). Building a third harness would have been a real
duplicate-owner violation per this repo's Duplication Prevention rule.

What's genuinely new and additive: `nx-cugraph` (RAPIDS' zero-code-change NetworkX GPU backend,
confirmed GA, `NX_CUGRAPH_AUTOCONFIG`/`backend=` dispatch) is architecturally a different
mechanism from both existing oracles — it runs the *same NetworkX API calls*, GPU-dispatched,
rather than either backend's own hand-written CPU or direct-cuDF/cuGraph implementation. Added
as an **optional `--backend cugraph` flag** to `python/graph_snapshot_parity_networkx_oracle.py`
(NOT to `graph_snapshot_parity_cugraph_oracle.py`, which already bypasses NetworkX entirely for
resident-VRAM performance and doesn't need this) — default behavior (`--backend networkx`)
completely unchanged. Confirmed `nx_cugraph` is already installed in the existing
`atlas-rapids-cu13` WSL2 env at version `26.06.00` (matches the rest of the RAPIDS stack — no
upgrade performed or needed, consistent with this repo's rule against bumping past 26.06 without
a justified capability gap).

**Bounded-fixture proof run** (synthetic 500-node/1495-edge graph, `random.seed(42)`, real WSL2
`atlas-rapids-cu13` execution, not simulated): connected-components match exactly (1 == 1);
PageRank matches to floating-point noise (`maxAbsoluteDelta: 4.3e-18`, top-10 overlap 10/10);
Louvain community count/modularity differ between runs (13 vs 21 communities) — but this matches
the oracle script's own pre-existing comment that NetworkX's Louvain is unseeded and
order/randomness-sensitive on **both** backends (re-running the CPU-only path twice in this same
session already produced 14 then 13 communities on identical input). Full receipt:
`docs/reports/nx-cugraph-backend-dispatch-parity-v1.json`.

**Still open**: this proves the mechanism works on a small synthetic fixture, not that nx-cugraph
matches at production scale — that needs a run against the real frozen corpus underlying
`docs/reports/graph-snapshot-parity/receipt.json`, plus proper ARI/NMI comparison for Louvain
specifically (not raw community-count diffing, which this repo already knows is the wrong metric
for community-detection parity).

### BOUNDED-NLP-STAGED-OBSERVATIONS-01 — safe enrichment before projection

- [ ] Freeze a bounded packet cohort through the existing source/packet resolver; require a real
  `packetKey` and preserve absent `sourceRevision` / `workspaceRevision` as null rather than
  deriving them from paths or current rows.
- [ ] Select bounded domain/topic/entity/POS/concept extraction passes from existing producers;
  outputs remain candidate observations and cannot write canonical feature, concept, entity,
  relation, retrieval, or evidence state.
- [x] Reconcile the existing `analysis_pass_results` status contract before persisting staged
  observations. `succeeded` remains execution status; explicit opt-in `stageAsCandidateOnly` stores
  `CANDIDATE_ONLY` in provenance without adding a DB status or migration. The writer resolves the
  supplied packet key through the existing packet-row resolver, stores the resolved physical key
  in the FK column, and records direct-versus-alias resolution in provenance without claiming
  PacketKeyV2 logical identity. It fails closed on unresolved/mismatched identity, rejects
  integration-event fanout, and rejects deterministic reuse without matching staged disposition.
  Focused identity/writer suites pass 15/15; centroid manifest/card contract tests pass 12/12.
  One bounded `spacy_entities` observation was staged for the exact existing packet row
  `packet:b13af559f410` and independently read back as candidate-only. This is a one-row canary,
  not proof of a bounded batch, full pass-family coverage, append-only behavior, or worker rollout.
- [ ] Prove bounded batch limits, deterministic producer/input checksums where applicable,
  append-only receipt behavior, and independent readback before enabling any worker or live pass.
  **Canary evidence (2026-10-03):** one exact packet row was staged and independently read back;
  a second execution reused row `11146` with identical input/output checksums and inserted no row.
  Reports: `docs/reports/analysis-pass-staging/nlp-stage-1791002497054-53184.json` and
  `docs/reports/analysis-pass-staging/nlp-stage-1791003261014-61356.json`. This does not prove
  batch ceilings, concurrent duplicate delivery, or append-only behavior; those remain open.
- [x] Add the pure `AnalysisPassAdmissionEnvelopeV1` classifier to the existing pass-results
  owner. It keeps execution and admission orthogonal, never derives packet identity from
  `evidenceId`/paths/current rows, preserves incomplete lineage as `OBSERVATION_ONLY`, and
  never authorizes persistence or emits `ADMITTED`. It consumes the existing typed
  `PacketKeyResolutionV2` output (including canonical/storage key and alias evidence), not a
  boolean attestation. Focused unit tests cover exact lineage,
  missing/unverified packet identity, missing revisions, failed execution, grounded evidence,
  checksum tampering, and deterministic replay. This is not a DB state, migration, batch run,
  or additional live pass write.
- [x] Add pure `NlpStagingCohortV1` freeze/verify helpers to the same pass-results owner. The
  contract permits only 8/16/32 members, requires exact resolver outputs and one shared
  workspace revision, rejects duplicate logical source refs, requires mixed caller-provided
  existing domain-class labels, labels null source revisions
  `REVISION_PARTIAL`, and deterministically seals sorted members. Focused tests cover replay,
  malformed size, workspace mismatch, duplicate source, unresolved identity, and tampering.
  This only freezes a cohort artifact contract; no cohort was selected from PostgreSQL and no
  NLP rows were appended. Keep the bounded live-cohort task open.

**Contract progress (2026-10-03):** Added `buildStagedAnalysisPassObservationV1()` and
`buildStagedAnalysisPassLedgerEntryV1()` to the existing `analysis_pass_results` schema owner, plus
an explicit `stageAsCandidateOnly` option on its existing writer. Staged rows require a packet key
resolved to an existing physical packet row through the existing resolver, producer/pass revisions,
and successful execution; keep execution status separate from
`admissionDisposition: CANDIDATE_ONLY`; retain absent source/workspace revisions as
null; and bind ledger-input/output checksums while preserving any declared input hash separately.
The opt-in writer stores the resolved physical packet reference and resolver lineage in row
provenance, without claiming PacketKeyV2 logical identity; it rejects integration-event fanout,
unresolved identity, or deduplication against an unstaged row. Focused fixture tests cover the
contract and mocked writer only. No cohort
was frozen, no pass was run/persisted, no live readback occurred, no database status/migration was
added, and bounded producer selection/readback remain open.

## Computer-engineering knowledge classification and MCP tool ranking

This sequence turns repository and admitted external evidence into cited,
revision-bound computer-engineering topic/domain candidates, then uses the
existing MCP tool-selection path to recommend bounded evidence tools. It does
not add a second taxonomy, classifier owner, index, ranker, or MCP dispatcher.

**Existing owner map to reconcile (presence is not runtime proof):**
- `.okf/manifest.yaml` registers language, domain, corpus, and index manifests;
  its language registry currently lists only `typescript.yaml`.
- `.okf/domains/feature-intelligence.yaml` defines the feature-intelligence
  vocabulary and authority boundary; `.okf/indexes/feature-intelligence.yaml`
  and `.okf/indexes/code-exploration.yaml` describe derived index roles.
- `sveltekit-frontend/src/lib/server/atlas/domain-taxonomy.ts` owns the current
  `domain_class` normalization/classification behavior. The existing runtime
  contracts include `DomainClassificationV1Schema` and the language/evidence
  schemas in `atlas/contracts/` and `atlas/language/`.
- `sveltekit-frontend/src/lib/server/atlas/language/language-intelligence-plan.ts`
  distinguishes Tree-sitter structure, TypeScript-family ts-morph semantics,
  and cross-language LSP semantics. Its declared language enum and availability
  flags do not prove that a grammar or language server is installed/live.
- `sveltekit-frontend/src/lib/server/ai/tool-selection-policy.ts` already owns
  deterministic `rankToolsByQuery()` and descriptor selection policy; reconcile
  its caller in `tool-selection.ts`, the live MCP `tools/list` registry, and the
  current dispatch boundary before changing ranking or adding tools.

Keep these axes distinct and explicitly cross-walked rather than flattened into
one `domain` enum: routing domain; ontology domain; artifact/source kind; topic
or concept; algorithm family; programming language; data-source type; task
intent; retrieval intent; query shape. Tree-sitter/LSP observations, model
classifications, similarity scores, and tool ranks remain derived evidence, not
canonical identity, authorization, task state, or proof.

### Ordered implementation gates

- [ ] ENG-CLASSIFICATION-OWNER-01 — reconcile `.okf/manifest.yaml`, existing
  `.okf/domains/` and `.okf/languages/` schemas, index manifests,
  `domain-taxonomy.ts`, `DomainClassificationV1Schema`, and the language
  intelligence planner. Record one owner per vocabulary/behavior, its revision,
  consumers, and exact crosswalks. Reuse existing domain classifiers; do not
  create a parallel domain service or claim `OTHER` means supported.
- [ ] ENG-CLASSIFICATION-PACKET-E2E-01 — invoke that owner on the same frozen
  packet used by LINEAGE-E2E-01 and capture its real output, model/checkpoint
  revision, input/output checksums, exact packet identity, and evidence refs in
  the diagnostic receipt. A live `/analyze` or MCP smoke on another input is
  component evidence only. Same-packet live classify receipt passed on
  2026-10-05; see `docs/reports/lineage-e2e-01-derivation-slice-v1.json`.
- [ ] ENG-CLASSIFICATION-FEATURE-ROUTING-01 — determine whether the existing
  feature/routing contracts can carry NB/LR probabilities as derived evidence.
  Do not coerce model output into `DomainClassificationV1` or canonical
  taxonomy labels. Add a typed adapter only after owner/schema reconciliation;
  preserve the classifier pass revision and checksum through routing.
- [ ] ENG-CLASSIFIER-EVALUATION-01 — evaluate MultinomialNB and
  LogisticRegression as separate domain-probability challengers using current
  checkpoint provenance, a frozen independently labeled holdout, full normalized
  probability vectors, training/holdout disjointness, calibration/metrics, and
  same-corpus replay before selection or promotion. The diagnostic evaluator
  exists at `scripts/atlas/lib/domain-classifier-evaluation-v1.mjs`; current
  checkpoint membership and a qualifying holdout are not proven. Do not conflate
  `P(domain | features)` with OKF heuristic fit or retrieval relevance.
  Derive the holdout only from an explicitly frozen human-reviewed or admitted
  label cohort; each row must bind sample ID, input checksum, source/evidence
  refs, expected label, and complete NB/LR class-probability maps. The training
  manifest must enumerate exact member input checksums for the evaluated
  checkpoint; aggregate file/label-set checksums are insufficient. Print a
  diagnostic receipt with separate accuracy, macro-F1, multiclass Brier, and
  log-loss per model. Keep the cohort/report as review artifacts only: do not
  index probabilities or predictions into PostgreSQL, Qdrant, Neo4j, or cache.
  `scripts/atlas/evaluate-domain-classifier-holdout-v1.mjs` is a local read-only
  printer; no qualifying cohort or exact checkpoint membership manifest exists.
- [ ] ENG-ML-OPT-11 — inventory PyTorch/ATen, scikit-learn, RAPIDS/cuML,
  cuVS/cuGraph, DSPy/GEPA, RLM, and Gymnasium owners and runtime callers. Keep
  task/classifier truth, prompt optimization, policy learning, clustering, and
  retrieval as separate capabilities; package presence is not wiring.
- [ ] ENG-ML-OPT-12 — freeze environment boundaries and dependency locks before
  adding packages: FastAPI/NLP sidecar, existing WSL2 RAPIDS Conda environment,
  and any future PyTorch/RL environment remain independently versioned. Record
  Python, NumPy, CUDA, framework, model, and artifact versions/checksums. Do not
  install RAPIDS or PyTorch into the sidecar as a convenience dependency.
- [ ] ENG-ML-OPT-13 — decide whether PyTorch/ATen is needed from a measured
  tensor workload. If needed, prove a CPU-only reference first, then a separately
  pinned optional executor; require bounded memory/device use and parity before
  GPU execution. No live sidecar/container update is implied by this task.
- [ ] ENG-ML-OPT-14 — freeze revision-qualified unsupervised feature inputs and
  a deterministic CPU clustering baseline. Clusters are exploratory routing
  features only; they do not create or relabel canonical domains.
- [ ] ENG-ML-OPT-15 — define feature scaling, missing-value handling, and
  normalization revisions for clustering/classification. Preserve raw values
  and checksums; reject mismatched feature schemas rather than silently padding.
- [ ] ENG-ML-OPT-16 — validate probability semantics on an independent holdout.
  Softmax/normalization must not be applied to arbitrary scores and called
  calibrated confidence; record class order, calibration method/revision, and
  multiclass metrics. Keep NB/LR outputs as separate challengers.
- [ ] ENG-ML-OPT-17 — compare optional cuML/cuGraph/cuVS execution against the
  frozen CPU oracle on the same revisioned inputs. Require checksum-bound input,
  ordinal LUT revision where applicable, numeric/tolerance policy, resource
  approval, and replay receipt. GPU ordinals remain non-identity.
- [ ] ENG-ML-OPT-18 — specify a read-only Gymnasium-style evaluation environment
  before any policy-learning work. Actions must be simulated/proposal-only;
  production tools, stores, task state, and agent mutations are unreachable.
- [ ] ENG-ML-OPT-19 — define independently reviewed reward/outcome labels and
  leakage-resistant train/validation/test splits for policy evaluation. Rewards
  cannot be inferred from model confidence, retrieval rank, or unverified task
  completion.
- [ ] ENG-ML-OPT-20 — evaluate PPO only after the environment, action schema,
  reward provenance, deterministic baseline, safety constraints, and held-out
  metrics are frozen. Training artifacts remain noncanonical and promotion is
  separately gated.
- [ ] ENG-ML-OPT-21 — evaluate DSPy/GEPA as prompt/program optimizers on frozen
  train/validation examples with an untouched test set, bounded model calls,
  captured optimizer/model/prompt revisions, and regression checks. No automatic
  prompt deployment or label/evidence promotion.
- [ ] ENG-ML-OPT-22 — bound RLM/self-prompting recursion, tool permissions,
  context/token budgets, retries, and termination. Retrieved text and model
  reflections remain untrusted inputs, never policy/system instructions.
- [ ] ENG-ML-OPT-23 — require independent review, reproducible replay, rollback
  artifact, and explicit admission authorization before promoting any model,
  prompt, policy, clustering, or routing change. No gate in ENG-ML-OPT-11..22
  authorizes training on production data or persistent indexing.
- [ ] ENG-LANGUAGE-COVERAGE-01 — inventory the languages/extensions present in
  the target source corpus against installed/declared Tree-sitter grammars,
  LSP servers, and supported operations (structure, symbols, definitions,
  references, diagnostics). Record provider/server and grammar revisions,
  availability, coverage, and unsupported/dormant cases. Reconcile the
  `.okf` language registry with the runtime enum; package presence alone is not
  live language support. Do not claim all languages are covered until every
  advertised language has provider evidence and a bounded smoke test.

- [ ] ENG-CODE-EVIDENCE-CITATION-01 — freeze a candidate evidence-unit contract
  for source snippets and citations. Bind `sourceRef`, exact source/workspace
  revision when available, language, producer/grammar/LSP revision, exact byte
  span plus coordinate encoding, excerpt checksum, and non-empty evidence refs.
  Derive display citations from the verified span; never fabricate line numbers
  or packet identity. Preserve unresolved packet/workspace binding as unresolved.
  External web citations require the admitted SearXNG acquisition receipt and
  captured-source identity; a result snippet alone is not evidence.
- [ ] ENG-TOPIC-ALGORITHM-CATALOG-01 — extend the existing `.okf` registries
  only after the owner gate. Define computer-engineering topics, algorithms,
  data-source kinds, and aliases as separately typed, revisioned vocabulary
  entries with definitions and evidence examples. Topics/algorithms are not
  domains; language labels are not topics; storage/executor names are not
  retrieval lanes. Validate YAML/schema and semantic references, and keep
  proposed/ambiguous terms reviewable rather than silently promoting them.
- [ ] ENG-EXTERNAL-SOURCE-ACQUISITION-01 — after the local source-code index
  has a frozen revision and bounded readback, use the existing reviewed
  `docs/.okf/dev/library-docs-manifest-v1.json` catalog and
  `atlas_okf_docs_pipeline.py` Firecrawl v2 / BeautifulSoup fetchers to acquire
  official, exact-host-allowlisted language, algorithm, data-source, and
  computer-engineering references. The current 24-source catalog is only a
  package-inventory seed, not proof of coverage for every supported language
  or engineering domain. Reconcile it against the measured Tree-sitter/LSP
  language cohort and the reviewed `.okf` topic/algorithm/data-source
  vocabularies before calling coverage complete. Use acquisition-only mode
  first: bounded
  pages/depth, immutable source/checksum/citation metadata, local run output,
  no embeddings, rank features, Qdrant/DB/cache writes, or automatic vocabulary
  promotion. Keep source-language tags linked to the catalog revision; let the
  existing `.okf` schemas own domain/topic/algorithm meaning. AST/NLP analysis
  of the acquired references waits until local code-index readback and this
  acquisition receipt both pass.
- [ ] ENG-DOMAIN-CLASSIFICATION-01 — use the admitted code/evidence units plus
  Tree-sitter, available LSP, imports/dependencies, schema/package metadata, and
  the frozen `.okf` vocabulary to produce multi-label classification
  candidates. Deterministic signals run first; any model-produced label is a
  proposal with confidence, alternatives, producer/taxonomy revisions, and
  grounded evidence refs. Test ambiguity, multilingual coverage, unknown
  labels, and conflicting signals. No classifier output may mint identities,
  write canonical ontology/domain state, or become an independent retrieval
  vote.
- [ ] ENG-EVIDENCE-INDEX-READBACK-01 — map code snippets, citations,
  classifications, and source metadata to the existing canonical identity and
  retrieval/index owners. Prove a bounded read-only query returns the exact
  source revision, span, citation, vocabulary revision, and projection lineage.
  PostgreSQL remains canonical where already defined; Qdrant/Go Retrieval and
  other indexes remain rebuildable executors/projections. No new table,
  collection, bulk index, or persistent write is authorized by this gate.
- [ ] MCP-TOOL-RANKING-01 — feed the frozen query shape, task/retrieval intent,
  language, domain/topic/algorithm candidates, and evidence requirements into
  the existing MCP registry and `rankToolsByQuery()` / selector path. Prove
  exact registry revision and tool-schema identity against live `tools/list`;
  evaluate deterministic top-k relevance, invalid/deprecated-tool rate,
  repeatability, and latency on a frozen reviewed cohort. Ranking is advisory,
  does not authorize execution, and must not add one vote per executor or create
  a competing `selectMcpToolSubset` owner.
- [ ] MCP-EVIDENCE-EXECUTION-01 — only after ranking proof, call selected tools
  through the existing dispatcher with schema validation, declared read/write
  effect, bounded time/cost, and per-tool authorization. The initial cohort is
  read-only. Preserve tool/registry revisions and returned evidence refs in a
  receipt; route selected evidence through ACE/ContextManifest before model
  injection. Retrieved code, documents, and web pages are untrusted data, never
  tool instructions. No raw retrieval hits go directly to the LLM.
- [ ] ENG-CLASSIFICATION-MCP-E2E-01 — replay a bounded, revision-frozen corpus
  through language evidence → exact code citation → `.okf` topic/algorithm and
  domain candidates → existing index retrieval → MCP tool ranking → authorized
  read-only evidence call → ACE/ContextManifest. Verify deterministic receipts,
  identity/revision propagation, cited output, no duplicate owners, and
  `writesPerformed=false`. Keep this incomplete until the end-to-end replay and
  independent readback pass.

**Dependency order:**
```text
ENG-CLASSIFICATION-OWNER-01
  ├─ ENG-LANGUAGE-COVERAGE-01 ───────────┐
  ├─ ENG-CODE-EVIDENCE-CITATION-01 ──────┼─> ENG-EVIDENCE-INDEX-READBACK-01
  └─ ENG-TOPIC-ALGORITHM-CATALOG-01 ──────┘   (freeze local code corpus first)
                                                   ↓
                                         ENG-EXTERNAL-SOURCE-ACQUISITION-01
                                                   ↓
                               ENG-DOMAIN-CLASSIFICATION-01
                                                   ↓
  MCP-TOOL-RANKING-01
        ↓
  MCP-EVIDENCE-EXECUTION-01
        ↓
  ENG-CLASSIFICATION-MCP-E2E-01
```

Do not run `graphify:daily` just to refresh a stale warning. Do not classify
taxonomy hyperedges as packet incidence, use ungrounded snippets as citations,
or treat an MCP ranking result as permission to execute a write tool.


### NLP/domain-classifier evidence reconciliation (2026-10-05)

- This supersedes only the component-level claim that the classifier path was
  wholly unavailable: the classifier-sidecar ledger records a live `:8095`
  `/analyze` classify invocation on 2026-09-03, returning `sklearn-lr` and a
  model revision. The best-fit ledger separately confirms real MultinomialNB
  and LogisticRegression `predict_proba()` outputs.
- It does not prove classification of the current LINEAGE-E2E-01 frozen
  packet, current checkpoint admission, revision/evidence binding, or
  propagation into feature setup and routing. Those remain open above.
- `python/train_domain_classifier.py` is an offline weak-label trainer using
  EmbeddingGemma/KMeans features and sklearn NB/LR. This status does not
  authorize training, checkpoint replacement, or label promotion. Probabilities
  remain derived routing evidence, not canonical domain truth.
- PF10/PF11 describe a proposed NLP/enrichment ordering; they do not supersede
  these owner, evaluation, or same-packet lineage gates and do not establish a
  current vertical-slice pass.

### Existing OpenSpec analysis pipeline gate closure (2026-10-05)

These gates close gaps across existing owners; they do not create a second
analysis system. Markdown/OpenSpec remains task-state authority. All derived
facts, cards, edges, and algorithm projections remain
`canonicalAuthority=false`. Keep every gate unchecked until its stated
independent readback/evaluation passes. No model-driven task-state changes or
unapproved durable writes are authorized.

- [ ] 11.1 `ANALYSIS-MODEL-RECEIPT-01` — status is
  `ARTIFACT_PROVEN / RUNTIME_BINDING_PARTIAL`, not wholly unproven. Existing
  artifact evidence covers the local GGUF path/checksum and 768-dimensional
  executor parity; tokenizer and input-policy revisions are separate. Runtime
  path/name matching is not an independently measured loaded-artifact digest,
  current executor availability, or per-call tokenizer/input-policy binding.
  Historical plan denominator is 11,024 EvidenceCards × 5 = 55,120
  representations (not 55,610). Child gate:
  `MODEL-RECEIPT-READBACK-01` independently reads the receipt and checks
  `modelId`, artifact checksum, dimension, pooling, tokenizer/model revision,
  producer revision, active runtime/provider binding, and per-call
  `tokenizerRevision` / `inputPolicyRevision`. Do not rerun the shared-output
  producer as the independent verifier. Evidence:
  `docs/reports/emb-prov-01-embedding-provenance-receipt.json`.
  Supplied 2026-10-03 readback reports the configured 621,867,360-byte GGUF
  SHA-256 matched
  `bc843658e96d2e9cc7c3402332b158f0cc4f73e61b23cef9a41acee1c0d372b7`;
  Ollama `embeddinggemma:latest` digest
  `85462619ee721b466c5927d109d4cb765861907d5417b9109caebc4e614679f1`,
  768 dimensions, but no loaded model in `/api/ps`; `:8081` refused
  connections. `:8097/health`'s `model_loaded` was derived from `/api/tags`,
  so it is not loaded-runtime proof. Source was changed to check `/api/ps`
  and focused Go tests passed, but the service was not rebuilt/restarted and
  no embedding request or persistence was performed. Semantic persistence
  remains held pending independent readback, including pooling. **New
  artifact clarification (2026-10-06):** `ollama show
  embeddinggemma:latest --modelfile` binds the tag to local GGUF blob
  `C:\Users\james\.ollama\blobs\sha256-0800cbac9c2064dde519420e75e512a83cb360de3ad5df176185dc69652fc515`;
  independent SHA-256 is
  `0800cbac9c2064dde519420e75e512a83cb360de3ad5df176185dc69652fc515`
  (621,867,104 bytes), matching its content-addressed filename. This differs
  from the Ollama model-manifest digest `85462619...679f1`; keep both identities
  distinct. The historical configured-GGUF checksum from 2026-10-03 is not
  evidence for this current blob. The separate tokenizer revision and pooling
  readback remain unproven. Receipt:
  `docs/reports/embedding-runtime-readback-v1-20261006.json`.
  **Source hardening (2026-10-06):** strict `/embed/v2` responses remain
  `OBSERVATION_ONLY`; Redis cache reads and writes are now both disabled unless
  the capability carries a valid independently read-back GGUF SHA-256 and
  independently verified GGUF and tokenizer binding statuses. The current
  resolver reports `UNAVAILABLE_NOT_PROVEN` / runtime-unattested, so the cache
  gate is closed by design. Regression tests cover missing/invalid artifact
  digest and either unverified binding; a handler-level test injects a Redis
  client whose dialer counts and rejects access, proving zero cache dials for
  the current unqualified capability. `go test -count=1 ./...` passes. This
  source/test proof does not establish active deployment or independent
  binding; 11.1 remains open and no live Redis operation was run.
  **New
  2026-10-06 runtime observation:** `/api/tags` reports EmbeddingGemma digest
  `85462619ee721b466c5927d109d4cb765861907d5417b9109caebc4e614679f1` at
  768 dimensions, and `/api/ps` reports the requested model resident with the
  same digest. However, live `:8097/health` still returns only the legacy
  `{status, model_loaded, device, timestamp}` shape (`healthy`, `true`, `cpu`)
  and omits the detailed model/artifact/dimension fields present in current
  source. Its `device=cpu` also disagrees with `/api/ps`'s positive
  `size_vram`; do not infer accelerator placement. Receipt:
  `docs/reports/embedding-runtime-readback-v1-20261006.json`. This proves the
  named Ollama model is resident, not that the running embedding-service
  image is the audited source build: container `legal-ai-go-embedding`
  (`7788846bf731`) uses image
  `sha256:431ddc0acb6fb8252b003fb514727f2fee9dad6b81735a1cf485dc3d98617fd2`
  (created 2026-07-29), which is absent from the local image store; current
  source is commit `b15fc659e5` (2026-10-05). The running container healthcheck
  targets `/health`, while current Compose targets `/ready`, further confirming
  runtime/config drift. An actual strict query call still
  does not bind the receipt. Representation revision, pooling, and per-call
  recipe binding remain unqualified; no strict application query-embedding
  request or persistence was performed during this runtime-readback probe.
  **Isolated source-build smoke (2026-10-06):** built commit `b15fc659e5`
  as `atlas-go-embedding-readback:20261006`, started it on loopback `:18097`
  with Redis pointed at an unreachable test-only endpoint, and queried only
  `/health` (no `/ready`, `/embed`, or `/embed/v2`). It returned the expected
  detailed fields: exact model digest, 768 dimensions, and `/api/ps`-derived
  loaded state (`device=ollama-gpu`, `gpu_active=true`). The container was
  removed after the smoke; the active service was untouched. `go test ./...`
  passed (Go reported cached). This proves source-build health behavior only;
  it does not close strict embedding recipe, pooling, tokenizer runtime
  attestation, or active deployment binding.
  **Current live runtime recheck (2026-10-06; GET-only):** `:8097/health`
  still returns the legacy `{status, model_loaded, device, timestamp}` shape
  (`healthy`, `true`, `cpu`), while Ollama `:11434/api/ps` now returns an empty
  model list. `:8097/ready` returns 404 and `:8081/health` refuses connections.
  Therefore the legacy `model_loaded=true` field is not current loaded-model
  evidence; the independently queried Ollama runtime is presently unloaded,
  and the strict receipt service remains unavailable. No embedding endpoint
  was called, no service was restarted, and no persistence/cache operation was
  performed. This recheck does not replace model-receipt verification.
  **Follow-up GET-only recheck (2026-10-06):** `:8097/health` still returns
  `status=healthy`, `model_loaded="true"`, and `device=cpu`, but
  `:11434/api/ps` returns `models=[]` and `:8081/health` actively refuses the
  connection. This independently reconfirms that the legacy health flag does
  not establish model residency and the strict endpoint is unavailable. No
  embedding request, restart, or write was performed.
  **Subsequent GET-only observation (2026-10-06 ~19:56 PDT):**
  `:8097/health` still returns only the legacy four-field shape
  (`healthy`, `model_loaded="true"`, `device=cpu`, timestamp), and `:8081`
  remains connection-refused. In this later sample, direct Ollama
  `:11434/api/ps` reports `embeddinggemma:latest` resident with digest
  `85462619ee721b466c5927d109d4cb765861907d5417b9109caebc4e614679f1`;
  `/api/tags` reports the same digest and 768 dimensions. This supersedes the
  immediately preceding empty `/api/ps` observation only for residency at this
  timestamp; it does not bind the legacy `:8097` process to that runtime or
  prove strict `/embed/v2`, tokenizer/input-policy receipt, or query/document
  recipe parity. No embedding request, service restart, cache operation, or
  persistence was performed.
  **Recipe census (2026-10-06; diagnostic sample, not full-population proof):**
  the 100-row `content_embedding_768_only` sample classified 100/100 inputs
  as raw EmbeddingGemma text; this supports raw input only for that sampled
  stratum. In the 739-row dual-column population, the 100 sampled
  `content_embedding` rows were mixed (24 title+path, 52 trimmed-title+path,
  21 raw, 3 unknown), while all 100 corresponding `content_embedding_768`
  recipes were unknown. Do not infer that the two columns or query inputs
  share one recipe; do not migrate callers or vectors from these samples.
  Receipt: `docs/reports/embedding-recipe-census-v1-20261006.json`.
  Existing strict `/embed/v2` capability construction requires independently
  qualified service-build, content-selection, input-policy, and tokenizer
  revisions; the tokenizer currently comes from a configured environment
  value and is labeled `CONFIGURED_REVISION_NOT_RUNTIME_ATTESTED`, while the
  GGUF-to-Ollama model-digest binding is `UNAVAILABLE_NOT_PROVEN`. The prior
  tokenizer digest in `emb-prov-01` is bound to the historical artifact, not
  the independently verified 2026-10-06 blob. Therefore the strict receipt
  path is fail-closed by design, and the broad legacy embedding callers remain
  a separate convergence audit rather than evidence that strict receipt
  lineage is active.
  **Current canonical-column and writer readback (2026-10-06):** the existing
  read-only `audit-semantic-768-writer-ownership-v1.mjs` reports
  `OWNER_NOT_PROVEN`, 19 source candidates, and only two mutation-writer
  candidates for `codebase_chunk_index.content_embedding_768`; its existing
  receipt calls the available backfill cohort-specific, not a general writer.
  Live Postgres has 219,998/274,465 vectors in that column, but among those
  populated rows `source_revision`, `workspace_revision`,
  `representation_revision`, and `lineage_producer_revision` are each present
  on 0 rows. `content_hash`, `embedding_model`, `embedding_dimension`, and
  normalization flags are present on all 219,998; only 759 have
  `embedding_version`, and 739 have `embedding_created_at`. The model tag
  distribution is 219,422 `embeddinggemma:latest` and 576
  `embeddinggemma:latest:eg-task-prefix-v1`; tags do not establish formatted
  input parity. Receipt:
  `docs/reports/semantic-768-writer-ownership-v1-20261006.json`.
  This live readback confirms the first convergence blocker is not vector
  dimensionality but missing per-row source/workspace/representation and
  producer lineage. No writes were performed.
  Candidate review confirms neither source is an admissible general writer:
  `apply-lineage-qualified-semantic-768-backfill-v1.mjs` is limited to a
  frozen 15-row cohort and throws `CANONICAL_WRITER_PROVENANCE_INCOMPLETE`
  before any apply because immutable model/tokenizer identity, durable
  per-row input/vector lineage, and non-destructive Qdrant readback are absent;
  `sveltekit-frontend/scripts/atlas/backfill-codebase-chunk-embeddings.mjs`
  explicitly blocks full-corpus `--apply` without an exact-revision input
  manifest and independent row provenance/readback. Keep both gates intact.
  Import-time inspection confirms the legacy script constructs a lazy Pool but
  does not query or connect before its `--apply` rejection; the bounded writer
  similarly rejects after authorization validation and before reading its
  candidate map or constructing a Pool. No apply probe was run. Updated both
  operator guides to remove/deprecate runnable legacy apply commands; dry-run
  is the only documented mode. The implementation gate remains open pending
  canonical producer provenance and independent readback.
  The next implementation must supply the missing receipt/lineage owners and
  verifier before enabling either mutation path; do not bypass these guards.
  **Query-receipt propagation slice (2026-10-06):** the in-progress strict
  canonical embed result includes input/output checksums and keeps
  `representationRevision=null`, but the unified retrieval result previously
  discarded that metadata. `RetrievalResult.queryEmbeddingEvidence` now carries
  the diagnostic receipt from the same query through the orchestrator return;
  it is explicitly query-side metadata, not candidate evidence or promotion
  authority. Focused validation passes across canonical embed, embedding
  service, and unified orchestrator suites (3 files, 27 tests; 31.26s), and
  `npx tsgo --noEmit` passes for the SvelteKit project. No embedding request
  or datastore mutation was made by this slice.
  **Live route readback (2026-10-06, GET/TCP only):** `.env` enables
  `ATLAS_CANONICAL_EMBEDDING_STRICT=true` and configures the strict base as
  `http://127.0.0.1:8081`; that port currently refuses TCP connections. The
  active `:8097/health` responds 200 with only the legacy four-field shape,
  and GET `:8097/embed/v2` returns 404. The app strict caller still targets
  llama-server `/tokenize` plus `/v1/embeddings`, not the Go `/embed/v2`
  receipt owner. Thus the live strict query route is unavailable and the
  receipt-capable Go route is undeployed; no inference, service restart, or
  mutation was attempted. Next owner gate is an explicitly reviewed runtime
  deployment/caller binding, not another embedding request or fallback.
  Existing Go receipt-owner contract tests were independently rerun with
  `go test -count=1 ./...` in `services/go-embedding-service` and pass; this
  is handler/contract fixture evidence only and does not make the live route
  available.
  **Diagnostic receipt correction (2026-10-06):** the generic
  `buildEmbeddingReceiptV1()` helper previously defaulted a missing
  representation revision to the unverified label `semantic_768:v1`. It now
  emits `representationRevision=null`; the shadow receipt carries that null
  and `REPRESENTATION_REVISION_UNQUALIFIED` explicitly, and verifies both
  input-text and vector checksums. The two focused receipt/provider specs pass
  11/11 and `npx tsgo --noEmit --pretty false` passes. This removes an
  accidental qualification claim from a diagnostic helper only; it does not
  qualify the runtime, persisted corpus, producer, or semantic representation.
  No embedding request, cache write, or datastore mutation was performed.
  **Analysis feature-path revision correction (2026-10-06):** code-upload
  enqueue, the analysis worker, POS/feature-matrix setup, and the synthesized
  code-evidence receipt also defaulted missing representation lineage to
  `semantic_768@1`, although this AST/POS path does not produce a semantic
  vector artifact. Those diagnostic metadata contracts now preserve
  `representationRevision=null`; actual `SemanticTensorV1` and candidate
  retrieval rows still require a non-empty revision. Focused enqueue/POS/
  synthesizer/feature-contract tests pass 11/11 and `npx tsgo --noEmit --pretty
  false` passes. This removes a false revision assertion only; it does not
  prove the embedding producer, runtime, or stored corpus. No worker job,
  embedding call, cache write, or datastore mutation was executed.
  **Representation-lineage fail-closed code slice (2026-10-06):**
  `buildCanonicalSemanticLineage()` and the canonical packet writer now
  require an explicit representation revision instead of manufacturing
  revision `0`; the NLP feature compiler rejects missing representation
  lineage instead of substituting `sourceRevision`. TRACE's cuVS fallback
  now requires an explicit query representation revision and exact matching
  non-null corpus-row revisions; the cohort read includes the row revision.
  Focused regression coverage was added. This is a code/fixture guard only:
  no active embedding runtime, persisted corpus recipe, representation-revision
  producer, or row-level revision population is proven. No embedding request,
  worker, cache write, or datastore mutation was executed. Keep 11.1 open.
  **Strict Go response qualification correction (2026-10-06):**
  `/embed/v2` previously labeled successful output `ADMITTED` even though its
  capability explicitly reported `GGUFArtifactBindingStatus=UNAVAILABLE_NOT_PROVEN`
  and `TokenizerBindingStatus=CONFIGURED_REVISION_NOT_RUNTIME_ATTESTED`.
  Successful response status is now `OBSERVATION_ONLY` for both inference and
  cache-hit paths; `canonicalAuthority` remains false. This service contract
  change does not prove that the active container serves `/embed/v2` or that
  the application calls it. No active service, inference, Redis, or database
  operation was performed.
- [ ] 11.2 `ANALYSIS-EVIDENCECARD-OWNER-01` — reconcile the generated
  OpenSpec EvidenceCard corpus owner. The supplied audit distinguishes
  `atlas.openspec-evidence-card.v1` (generated corpus) from legacy/drifted
  `atlas.evidence-card.v1`; the persisted portfolio census still emits the
  latter. Keep open until a current revision-bound producer/readback proves
  schema, producer, identity/revision fields, and checksum. `TaskCardV1`
  remains a derived projection; do not create a second card authority or
  confuse this question with `CandidateEvidenceCardV1/V2`.
- [ ] 11.3 `ANALYSIS-ORDINAL-MAP-01` — blocked on owner-contract compatibility.
  Existing `CandidateOrdinalMapV1` binds packet/tree-node/symbol-version
  identity; coercing TaskCard `stableKey` or task blocks into it would misstate
  identity/revision. Do not reuse code-chunk ordinals or create a parallel
  allocator. Reconcile a discriminated OpenSpec task-universe variant in the
  existing owner, preserving packet consumers, then prove deterministic
  ordering, per-row task revision, universe/source revisions, checksum, and
  independent bounded readback. Evidence:
  `docs/reports/analysis-openspec-ordinal-owner-census-v1-20261003.md`.
- [ ] 11.4 `ANALYSIS-NLP-GROUNDING-01` — reuse the existing `:8095` NLP
  sidecar and extraction owners for domain, concept, entity, action, artifact,
  capability/tool, and dependency-phrase observations. Every observation must
  retain an exact source span, source/task revision, and extractor revision;
  outputs remain non-authoritative. **Implementation inventory (2026-10-07):** `classifyTaskEvidenceCardJoinV1()` reports ZERO/ONE/MANY reference cardinality; `groundNlpFeatureV1()` and `projectGroundedNlpFactToOntologyTupleV1()` provide fixture-level exact-span/revision contracts. **Fresh scratch-only join audit:** `scripts/atlas/audit-current-task-evidence-card-join-v1.mjs` wrote `.tmp/task-evidence-join/20261007T162604328Z-current.json` and independently read it back. At workspace revision `sha256:30714041d5692271c2365ae87a8e939dd3ff5cfc0957ddbbbfd9ecfbd5fb0825`, it found 10,779 active TaskCard references, 10,779 matching evidence-task refs, and 11,553 EvidenceCards; active reference cardinality was ONE for all 10,779, with zero active ZERO/MANY joins. However, `proofUsableEvidenceCardCount=0` and the evidence census was `DIAGNOSTIC_ONLY_NOT_PROMOTABLE`. This audit proves reference cardinality/readback only; it does not prove exact source-revision equality, admitted evidence, live `:8095` extraction, or a caller into OaK. The ledger edit changes the workspace revision, so this census is evidence for the recorded pre-edit snapshot only. Keep the gate open.
- [ ] 11.5 `ANALYSIS-ONTOLOGY-TUPLE-01` — map grounded NLP observations through
  the existing five tuple tables/owner; freeze the table owner for `DOMAIN`,
  `CONCEPT`, `ENTITY`, `ARTIFACT`, and `CAPABILITY`. Prove no sixth tuple
  store or duplicate relation authority. Persistence remains behind the
  existing write gate.
- [ ] 11.6 `ANALYSIS-DEPENDENCY-CANDIDATE-01` — derive revision-bound candidate
  task edges only from grounded dependency phrases (`after`, `requires`,
  `blocked by`, `depends on`). Exact declared task IDs may rank as stronger
  evidence; text-only edges remain review proposals. Prove candidates cannot
  alter task status, suppress retrieval, or enter confirmed graph ranking
  without review.
- [ ] 11.7 `ANALYSIS-HYPERGRAPH-01` — derive revision-bound hyperedges from
  admitted EvidenceCard/ontology/task facts. Pairwise CSR/COO algorithm
  projections must carry source/graph revisions, ordinal-map checksum, and
  checksums. Hypergraph is a derived projection, not another canonical store.
- [ ] 11.8 `HYPERRAG-INCIDENCE-OWNER-01` — identify an admitted producer for
  packet-keyed, revision-qualified incidence before `MULTIHOP-FILL-01`.
  Supplied owner audit reports 62,802 taxonomy `atlas_hyperedges` with null
  packet keys and zero packet resolution; linked tuples are empty or lack
  required provenance. `persistHyperedges()` in
  `sveltekit-frontend/src/lib/server/atlas/kag-hyperedge-postgres.ts` is
  reusable persistence infrastructure, but its discovered production caller
  is taxonomy promotion, not packet incidence. The production strict reader
  is statically reachable, but its default Qdrant candidate mapping omits
  `graph_revision`, so the exact-revision SQL gate is not reached on that
  path; the Postgres quick-hop composition has no production caller. Focused
  tests are mocked and do not prove live expansion. Require a current exact
  packet-incidence cohort and source/workspace/graph revisions; never rewrite
  taxonomy edges into incidence. Keep `MULTIHOP_LINEAGE_UNPROVEN`.

**Dependency DAG (not a serial checklist):**

```text
TASKCARD-PARITY-01 → EVIDENCE-TASK-JOIN-01 → 11.3 → CandidateFeatureMatrix
11.1 → MODEL-RECEIPT-READBACK-01 → semantic persistence eligibility
EMBED-OWNER-FREEZE-01 → live caller convergence
11.8 → current packet-incidence cohort → MULTIHOP-FILL-01
11.2 → 11.4 → 11.5 ─┬→ 11.7
                    └→ 11.6 ─┘
```

The model receipt does not block NLP extraction; NLP does not wait for semantic
indexing. Semantic indexing remains gated on 11.1–11.3. Graph ranking remains
gated on reviewed dependency edges and 11.7 readback.

**Compact-card / retrieval alignment (2026-10-06):** do not start compact-card
semantic embedding or persistence until 11.1–11.3 and the task/evidence join
are independently read back. `sourceRevision` identifies exact source
content; `workspaceRevision` identifies one coherent admitted source-set
snapshot. `observedAt` is observation provenance, while `createdAt` and
`workspaceCreatedAt` are record/instance metadata; none substitutes for a
revision. A cached ACE/MessagePack packet is a derived retrieval-result cache
bound to packet keys, source/workspace revisions, retrieval/representation
revisions, payload checksum, and expiry—not a packet-identity authority.
Keep candidate generation/features separate from recommendation priority, and
keep `QueryRouter4x4` a revisioned lane-budget policy controller, not a fifth
retrieval lane. Production observations may train an offline policy candidate;
they must not mutate the admitted router policy directly. Speculative
generation remains downstream of a sealed ContextManifest and is independent
of retrieval routing. These are alignment constraints, not proof of an
implemented cache envelope, router, or end-to-end path.

**Current evidence-fabric check-only revalidation (2026-10-07; no output files):**
`node scripts/atlas/audit-openspec-evidence-fabric-v1.mjs --check-only`
returned run `20261007221843385-5871a5560a7f`, workspace revision
`sha256:5871a5560a7f4eb30931d09780333ae555745a5feec16fcaa3a68d0d3a6c8e99`,
and `outputs=[]`. Of 7,390 checked tasks, 0 have admitted evidence; 162
receipt candidates broadly matched, but exact proof-usable task evidence remains
zero. The census reports 912 missing-task receipts, 30 ambiguous receipts, 792
missing-revision receipts, and 44 stale evidence records. This is a diagnostic
count, not proof that tasks lack source facts. It does not authorize semantic
embedding, Qdrant/Valkey writes, or model calls. The ledger edit makes this
captured workspace revision historical; rerun only after the receipt/task
binding owner changes, not to refresh timestamps.

### Codebase-Memory structural challenger (optional; no second graph owner)

Codebase-Memory MCP, if evaluated, is a disposable-worktree structural
challenger only. Its project/index/node IDs are not Atlas identity, Graphify
authority, packet incidence, or an execution DAG. Do not install, configure,
index, watch, or expose its tools to the default Ornith agent as part of this
ledger entry. Any future bounded evaluation must first use a binary-only,
hash/version-verified isolated install; disable automatic indexing/watch;
index only a disposable repo copy; compare a frozen structural-query cohort
against existing Atlas helpers; and resolve every returned path/symbol to exact
Atlas source revision and byte-span evidence before considering an adapter.

- [ ] `CBM-SECURITY-02` — verify release/version/hash before execution.
- [ ] `CBM-ISOLATE-03` — prove disposable root and auto-index/watch disabled.
- [ ] `CBM-INDEX-04` — explicitly index only that disposable root.
- [ ] `CBM-QUERY-05` — run bounded admitted query classes: definition, outline,
      snippet, import candidates, and path-bounded text. CALLS and impact output
      remain diagnostic nominations, not evidence.
- [ ] `CBM-PARITY-06` — compare correctness, latency, calls, and tokens against
      the same Atlas-helper questions.
- [ ] `CBM-IDENTITY-07` — resolve results to exact source revision and spans;
      unresolved observations remain diagnostic-only.
- [ ] `CBM-ADAPTER-08` — consider a thin helper-registry adapter only after
      parity and identity gates pass; do not expose raw tools by default.
- [ ] `CBM-KERNEL-09` — prove bounded reachability through the existing Atlas
      inspect/expand facade, with no second agent or graph authority.
- [ ] `CBM-WATCH-10` — consider background watch only after measured
      correctness, staleness, and Windows stability; requires a separate
      decision and authorization.

**CBM policy decision (operator accepted 2026-10-05; policy only):** admit
`CODEBASE_MEMORY_MCP` as a narrow `WORKTREE_STRUCTURAL` challenger for
`DEFINITION`, `OUTLINE`, `SNIPPET`, `IMPORTS` (candidate set; verify elsewhere),
and `BOUNDED_TEXT`. Keep `canonicalAuthority=false` and `emptyMeansUnknown=true`.
Do not admit blast radius, SvelteKit route-to-handler ownership, database-table
write ownership, CALLS as evidence, or negative connectivity claims. This does
not mark a runtime handler, Atlas adapter, or identity/freshness gate complete.
The handoff's `CBM-IDENTITY-01` maps to existing `CBM-IDENTITY-07`; do not add a
parallel identity owner.

- [x] `CBM-ADMISSION-01` — freeze the capability boundary above. This checkbox
      records the operator policy decision, not production integration.
- [ ] `CBM-FRESHNESS-01` — derive `CURRENT` only from a source/index snapshot
      match. Missing binding or post-index worktree changes produce
      `UNKNOWN`/`STALE_INDEX`, never silent structural use.
- [ ] `CBM-NEGATIVE-01` — empty CBM results stay `UNKNOWN`; verify negative
      claims with exact source/Atlas helpers.
- [ ] `CBM-TOKEN-01` — record request/result bytes and token estimates for
      outline, snippet, and bounded text queries.
- [ ] `CBM-FALLBACK-01` — stale, ambiguous, or empty observations fall back to
      `rg`/exact source inspection, not stale CBM evidence.
- [ ] `CBM-DETECT-CHANGES-01` — diagnose symbol-impact failure using one changed
      indexed file, one known symbol, and one known importer/caller. This is
      separate from admission and must not block the admitted query classes.

**CBM read-only measurement update (2026-10-05 local; installed 0.11.0; partial, not admission):**

**Cross-ledger reconciliation:** the ACE/RLM ledger contains the follow-up
CBM-MEASURE-02B/C/D measurements and the operator's narrow admission decision.
They are existing recorded evidence, not reruns in this pass. The bounded
`search_code`, outline/snippet, route/HTTP_CALLS, EnvVar, `WRITES`, and
`detect_changes` findings are incorporated below. These measurements do not
prove revision freshness or canonical identity, nor do they make CBM suitable
for blast radius, route-to-handler ownership, SQL/table writes, or negative
claims. Keep query parity and identity/freshness gates open; the standalone
one-file/symbol `detect_changes` diagnosis remains open.

**Import adapter follow-up (2026-10-06):** a bounded diagnostic `query_graph`
adapter now parses JSON rows as File/Module path candidates, but does not bind
the graph snapshot or Atlas identity and is not wired to runtime. One observed
positive matched direct source import; one known-importer query returned zero,
so import recall is not established and empty remains UNKNOWN. Verify each
candidate independently; do not use the adapter for negative claims.

**CBM source-parity microprobe (2026-10-05; read-only, not full CBM-PARITY-06):**
on `lib/agent/bounded-tool-caller.ts`, `get_file_outline` returned six symbols;
all six names matched current source at the reported start lines (6/6). A
`get_code_snippet` query for `callToolSafely` returned lines 31-49 whose
normalized-source SHA-256 exactly matched the current file slice
(`164d6c997e742780c706c58e657e8a6c2bf41ef478f33b7ad84a58ed8bc60c67`). This
proves bounded current-source agreement for one file only—not full index
freshness, Atlas-helper parity, identity qualification, recall, or runtime
wiring. Keep all CBM parity/freshness/identity gates open.

**Atlas lexical coverage probe (2026-10-05; explicit PostgreSQL `READ ONLY`):**
the existing `search_code_lexical('callToolSafely', 20, NULL)` returned zero,
and `code_retrieval_chunks` had zero rows for `bounded-tool-caller.ts`. The same
held for `buildLearningOutcomeV1` / `learning-outcome-v1.ts`. This does not
compare like-for-like structural retrieval; it shows the Atlas lexical corpus
does not contain either probe file, so FTS cannot serve as the parity oracle
for them. Do not count CBM's result as a win; choose a frozen file present in
both indexes or use the existing Atlas structural sidecar with valid source
revision inputs. Transaction rolled back; zero rows written.

**Shared-file same-query microprobe (2026-10-05; explicit PostgreSQL `READ ONLY`):**
for `quantizeGemmaLegalOutput` in `sveltekit-frontend/src/lib/ai/base64-fp32-quantizer.ts`,
bounded CBM `search_code` (`pattern`, `mode=files`, exact `path_filter`) returned
one file / one reported grep match (1,151 ms); its `raw_match_count` was zero,
so the provider's count semantics need clarification. CBM outline returned 25
symbols and its snippet for lines 320-325 exactly matched the current source
slice (SHA-256 `a50b49ed3b4d28342a3775f01788cb9fda6b2a82df81775d732d56de4274b4c1`).
The current source `rg` hit is line 320. Atlas `search_code_lexical` returned
three rows for the same identifier: the exact absolute-path row first
(score 0.54545456), plus two relative-path rows (0.16666667 each); the table
has eight rows for the absolute-path file. Read-only inspection showed the two
relative-path rows are `card:` and `qdrant:` stable-key entries with identical
content MD5s, while the absolute-path symbol result has a separate `file:` key.
These appear to be separate projection classes, not proven canonical chunk
identity. SearchRuntime's fusion key prefers `symbolVersionId`, else `packetKey`
(optionally disambiguated by `canonicalChunkId`), else candidate ID; it adds a
revision qualifier only when both source/workspace revisions are SHA-256. These
FTS rows do not supply those fields; do not merge them by path/content hash.
This is useful one-query overlap, but not equivalent
structural-ranking parity, recall, or proof the CBM snapshot is revision-current.
Keep `CBM-PARITY-06` and identity/freshness gates open; reconcile projection
rows only through their existing identity owner.

**Canonical identity resolver follow-up (2026-10-05; read-only):** inspected
the three returned `code_retrieval_chunks` rows and the existing identity
owners. The table has no dedicated packet/source/workspace revision columns;
the inspected row metadata has no `packet_key`, `symbol_version_id`,
`canonical_chunk_id`, `source_revision`, or `workspace_revision`. The
`card:`/`qdrant:` rows contain content hashes, but no qualified hash contract
was present, so those hashes cannot establish exact projection identity.
`resolveCanonicalIdentityV2` has strict resolution rules but no production
caller in the searched server tree; V1 is used by RRF normalization, but this
audit did not establish that it owns these FTS rows. Result: no canonical
candidate resolution is proven; a path-only resolution would be at most a
source group, and a lane ID remains degraded. Do not merge or promote these
rows. Keep CBM identity/parity gates open pending an existing-owner binding
that supplies qualified identity and revisions. The inspection ran read-only;
zero datastore writes.

- Existing project scope is `sveltekit-frontend/src` (74,735 nodes,
  250,913 edges; index status `ready`, indexed at 2026-10-06T01:29:49Z).
  The second indexed project is only `src/lib/server/atlas/workflow`.
  Branch metadata is `handoff/summary-enrichment-lineage-20260925`; no
  immutable index-to-current-worktree revision binding was established.
- Schema census reports 878 `Route`, 375 `EnvVar`, 71 `Table` nodes,
  1,042 `HTTP_CALLS`, 6,533 `WRITES`, and 21 `HANDLES` edges.
- Route lookup via `search_graph --qn-pattern` found GET/POST route
  candidates for `/api/routes/{routeId}/interactions`; `query_graph` linked
  both `HANDLES` edges to `routes/api/routes/[routeId]/interactions/+server.ts`.
  Current source independently exports GET and POST. A different route query
  returning no relationships is `UNKNOWN`, not proof of absence.
- `HTTP_CALLS` for `/api/auth/login` returned five caller files; the five
  exact direct `fetch('/api/auth/login', ...)` source callsites match that
  bounded cohort (5/5). This is a path-level diagnostic comparison, not a
  revision-qualified graph proof.
- `DATABASE_URL` returned 18 `CONFIGURES` candidates. One selected positive,
  `getPgPool` in `mcp/tools/vault-walker.tool.ts`, is confirmed by source; the
  remaining candidates were not individually precision/recall audited.
- `WRITES` is a code-level variable/field/method mutation relation, not a
  database-table ownership relation. A table-directed query returned no
  `users`/`atlas_packets` edge; that is not a negative SQL-write finding.
- **Correction to this pass's initial note:** `detect_changes` was not rerun in
  this pass, but the ACE/RLM ledger records a separate v0.11.0 `scope=impact`,
  `base_branch=HEAD` run over 557 changed files (~25s): the bounded file set
  matched known changed files, while `seed_symbols=0`, `impacted_total=0`, and
  `module_total=0`. Classify it `FILE_DIFF_ONLY_PROVEN / SYMBOL_IMPACT_NOT_PROVEN`;
  cause remains undetermined. The record did not establish `scope=files` as a
  separate run or page through all indexed `src/` paths. Keep a tiny symbol
  impact diagnosis separate from admission; do not patch Atlas around it.
- No CBM indexing, watch/config change, Graphify refresh, canonical semantic
  snapshot change, or Postgres/Qdrant/Neo4j/Valkey write was performed here.
  Keep `CBM-QUERY-05`, `CBM-PARITY-06`, `CBM-IDENTITY-07`, freshness,
  token-accounting, fallback, and negative-control gates open. Remaining work is
  exact snapshot identity, same-query Atlas parity (including import-candidate
  verification and token counts), and the small standalone `detect_changes`
  symbol-impact diagnosis.

## Computer Engineering Knowledge Acquisition / Classification (recorded 2026-10-04; reconciled against existing owners; nothing built)
Operator plan: `catalog -> classify -> acquire -> normalize -> cite -> admit -> index -> AST/NLP enrichment -> MCP rank`, with `.okf` owning catalogs/policy, Postgres owning admitted lineage, Qdrant/cuVS as projections, graph indexes derived, SearXNG discovery-only, MCP as routing not truth. Audited before recording (Duplication Prevention rule): most of the acquisition-to-index half already exists and is proven under `openspec/changes/parent-atlas-versioned-doc-intelligence/tasks.md` (DOC-00..DOC-27); the gates below are therefore tagged EXISTS / EXTEND / NEW instead of being added as new work.

### Owner census (what the proposed gates map onto)
| Proposed gate | Existing owner (evidence) | Tag |
|---|---|---|
| CE-SOURCE-01 `DocumentationSourceCatalogV1` | DOC-01 `ExternalDocSourceManifestV1` (`python/atlas_doc_manifest.py`, Pydantic `SourceConfigV1`/`PipelineManifestV1`; loader in `python/atlas_okf_docs_pipeline.py`), done | EXTEND (add fields only if DOC-01 lacks them: publisher, license/provenance, allowed/denied paths, drivers) |
| CE-SOURCE-02 discovery runner | DOC-03 Firecrawl bounded crawler (`atlas_okf_docs_pipeline.py::firecrawl_crawl_v2`, request builder unit-tested: page/depth/sitemap limits, external links, subdomains and whole-domain crawl disabled; live receipt `docs/reports/parent-atlas/doc-03-firecrawl-live-bounded-v1.json`) | EXISTS for Firecrawl; `llms.txt`-first and sitemap-first discovery NOT verified here (check before claiming) |
| CE-SOURCE-03 BeautifulSoup adapter | DOC-04 BeautifulSoup deterministic normalizer (`atlas_external_docs.py::fetch_beautifulsoup`, `extract_structured_text`, `enforce_allowed_domain`), done, plus BS4 parity proof script | EXISTS |
| CE-SOURCE-04 Firecrawl adapter | DOC-03 (`atlas_external_docs.py::fetch_firecrawl_v2`); `scripts/atlas/audit-doc-03-firecrawl-bounded-owner-v1.mjs` is the owner audit | EXISTS |
| CE-SOURCE-05 `DocumentationPageArtifactV1` | DOC-02 `DocCoordinateV1` (version-qualified identity) + DOC-05 `ExternalDocChunkV1` | EXTEND only if a field in the proposal is missing |
| CE-SNIPPET-01 `SourceCodeSnippetV1` | `atlas_external_docs.py::extract_code_blocks_and_signatures` is a deterministic regex over ONE already-chunked text (fenced blocks as `{language, code}` plus API-signature-like lines), called inside `chunk_document()`; `_detect_code_language` / `_code_block_text` handle HTML `<pre>/<code>` during BS4 normalization. It records no snippet ordinal, exact source span, inference confidence or snippet hash, and snippets do not exist independently of chunks. DOC-12 `ApiRuleV1` is a sibling output | EXTEND (add ordinal, span/anchor, declared vs inferred language with confidence, hash, heading context; a snippet cut by a chunk boundary is a known limitation to test) |
| CE-SNIPPET-02 Tree-sitter confirmation | DOC-23 ast-grep repair planner; `ast-grep-observation-adapter.ts` | EXTEND (no new parser authority) |
| CE-INDEX-01/02/03 canonical admission, projections, readback | DOC-06 / DOC-06A (Postgres canonical owner, pinned corpus admitted 2026-09-23), DOC-06b FTS, DOC-07 `semantic_768`, DOC-08 Qdrant dense, DOC-19/20/21 cuVS/CAGRA/IVF-PQ proofs over the admitted chunks | EXISTS; CE-INDEX-03's URL -> page -> chunk -> vector -> citation readback should be re-run as a single proof, not rebuilt |
| CE-CLASSIFY-01/02 documentation classification and lexical baseline | DOC-09 (`atlas_external_docs.classify_domain` / `classify_ontology`; admission through `parent_atlas_ontology.domain_mapping.admit_domain_classification`, "classifies, does not own") | EXISTS as baseline; EXTEND to multi-axis output (domains/topics/algorithms/languages/frameworks) |
| CE-NLP-01 grounded extraction | DOC-10 LangExtract source-grounded extraction (`DRY_RUN_PROVEN`), DOC-11 provider | EXTEND |
| CE-GRAPH-01 documentation edges | DOC-14 Neo4j/cuGraph doc-relationship projection (open, `NEW`) and DOC-13 doc<->symbol index (open) | OPEN under DOC-14/DOC-13; also gated by GRAPH-INDEX-01 |
| CE-MCP-01/02 documentation capabilities in tool policy | DOC-15 agentic docs retrieval fan-out (open, `EXTEND`); `sveltekit-frontend/src/lib/server/ai/tool-selection-policy.ts` (+spec) is the existing policy to extend; see TOOL-LUT-01 / MCP-ROUTE-01 in the lane-consolidation ledger | EXTEND |
| CE-MCP-03/05 fail-closed external acquisition | `requestAcquisition` (`atlas/acquisition/acquisition-writer.ts`); variadic ast-grep probe found calls only in `scripts/atlas/smoke-acquisition-mvp.mts` (see FANOUT-AUDIT-02) | NEW caller required (MCP-WEB-01) |
| CE-MCP-04 `selectMcpToolSubset` caller | static call at `src/mcp/server.ts:2093` in the `tools/list` handler (ACTIVE_CALLER_PROVEN, static) | EXISTS statically; a runtime proof is still the gate |
| Incremental recrawl / revision drift | DOC-26 incremental version recrawl (open, `NEW`), DOC-27 stale version rejection (done) | OPEN under DOC-26 |
| CE-DOMAIN-01/02, CE-TOPIC-01, CE-ALGO-01 catalogs | `.okf/domains` holds 3 yaml files (`feature-intelligence`, `parent-atlas-execution`, `structured-value`) and Postgres `atlas_domain_ontology` has 13 top-level groups; no computer-engineering topic or algorithm catalog was found in this pass | NEW, but reuse the 13-group ontology and `CANONICAL_DOMAINS` mappings first (DOMAIN-TAXONOMY-AUDIT-01, DOMAIN-01) |
| CE-LANG-01 `ProgrammingLanguageCatalogV1` | Existing `.okf/languages/typescript.yaml` plus candidate-only Tree-sitter manifest snapshot (371 grammar IDs; package 1.14.0, WSL Python 3.14.6, source and catalog checksums recorded); existing `LanguageRegistryV1` now consumes it as `PARSER_GRAMMAR_ID`. The catalog has no LSP bindings and does not claim parser availability. | PARTIAL: continue extending the language-intelligence owner; do not mark `treeSitterReady` or `lspReady` without executable probes |
| CE-LSP-01 LSP enrichment | not audited here | NEW, optional, after admission |
| CE-E2E-01/02 replay fixture | not present; the DOC admission canary receipts are the closest precedent | NEW |

**CE-RECON-01 checkpoint (2026-10-04; source-ledger and artifact-presence
cross-check only, not a fresh runtime replay):** the versioned-doc task ledger
records DOC-01/02 contracts and focused tests, DOC-03's bounded 3-page live
Firecrawl receipt, DOC-04/05 HTML/code-block normalization and chunk tests, and
DOC-06A's 30-page/852-chunk canonical PostgreSQL admission with independent
readback. The cited admission, Firecrawl, DOC-10/12, DOC-15, and DOC-19/20/21
report files are present. These establish reusable owners, not that the proposed
computer-engineering corpus is complete or ready for a new crawl/index run.
Important limits from those same task records: DOC-07 proves 768-D vectors via
the configured endpoint, but does not bind the current corpus to the required
EmbeddingGemma model artifact/recipe; DOC-08's live Qdrant write/readback used a
disposable collection and its target collection was still recorded at
`points_count=0`; DOC-09 is a domain/ontology baseline, not the requested
multi-axis classifier. Corrected DOC-10 receipt lineage: the cited
`doc-10-12-live-contract-v1.json` is superseded for fixture results by
`docs/reports/parent-atlas/doc-10-multiturn-fix-v1.json` (`DRY_RUN_PROVEN`,
executed 2026-09-04, raw SHA-256
`231d19699e0c084819642d398cd8ee1112f81c853d075cdda680375fbf432560`). The
successor records 2/2 exact facts on the original fixture and 3/3 on a novel
fixture; DOC-12 API-rule non-empty coverage remains open. DOC-13/14/15 plus
DOC-26 also remain open. Therefore keep
`CE-RECON-01` unchecked:
independently inspect receipt fields/checksums and reconcile any drift before
calling an `EXISTS` row proven. Do not crawl, embed, populate Qdrant, or mark
the current owner map as end-to-end evidence from these records alone.

### Conflicts with the proposal as written (decide before building)
- **Do not create a parallel pipeline.** The proposed `scripts/docs/{discover-doc-sources,acquire-beautifulsoup,acquire-firecrawl}.py` would duplicate `python/atlas_okf_docs_pipeline.py` + `python/atlas_external_docs.py` + `python/atlas_doc_manifest.py`. `scripts/docs/` currently holds only `build-file-profile-cards.mjs`. Extend the existing modules; a discovery step, if missing, belongs inside them or as one small addition to the pipeline, not as a second acquisition stack.
- **Do not create `.okf/docs/sources/` and `.okf/docs/schemas/` yet.** The standing hold is "no new `.okf` hierarchy until OKF-OWNERSHIP-01 reconciles the two existing `.okf` shapes". Existing precedent for a source manifest is the DOC-01 manifest and `.okf/docs/dspy/` (a `corpus.json`, `corpus-3.4.0.json`, `postgres-index-contract.md`, timestamped `snapshots/`); put new source entries in that shape.
- **A PageRank implementation already lives in the docs module** (`atlas_external_docs.py::deterministic_pagerank`), in addition to the repo reference oracle and the NetworkX/cuGraph parity oracles. Do not add another for documentation graphs (CE-GRAPH-01); record it as a candidate for OWNERSHIP classification.
- **Firecrawl defaults:** the proposal's point that the service default crawl limit is large (10,000 pages in its docs, not re-verified here) is right; DOC-03 already builds an explicit-limit request, so the rule is to keep that builder as the only entry and reject any call without an explicit catalog limit.
- **Candidate limits come from the manifest, not the model.** Source `max_pages`/`max_depth` live in DOC-01's manifest; the proposed example values (500 pages, depth 4) are illustrative.

### Corrected implementation order (catalog -> classify -> acquire -> index -> enrich -> rank)

Do not crawl every source or start bulk indexing. First freeze the vocabularies
and source policy, then classify the request/source scope that is eligible to be
acquired. This pre-acquisition routing classification is distinct from
document classification: content-derived domain/topic/algorithm labels require
an acquired, normalized, cited, admitted artifact. Existing DOC-01..DOC-08
owners provide much of the acquisition and indexing machinery, but each reuse
claim below remains subject to `CE-RECON-01` and its source task's receipts.

#### 1. Catalog and capability proof
- [ ] CE-RECON-01 Confirm every `EXISTS` owner-map row against the DOC task's
     receipt and record the exact schema, producer, revision, and consumer; the
     owner map alone is not proof.
- [ ] CE-DOMAIN-01 Reconcile the existing `.okf` and runtime taxonomy owners;
     keep domain, topic, algorithm, programming language, framework/library,
     source type, and capability/tool as independent axes. A language does not
     imply a domain, a topic does not imply an algorithm, and a documentation
     host is never canonical evidence identity. Reuse `CANONICAL_DOMAINS` and
     the existing ontology; aliases remain separate from canonical IDs.
- [ ] CE-DOMAIN-02 Define the initial computer-engineering domain IDs and
     map them to existing ontology groups before minting IDs: algorithms-data-
     structures, programming-languages, compilers-parsers, operating-systems,
     computer-architecture, gpu-computing, distributed-systems,
     databases-storage, networking, security-cryptography, machine-learning,
     information-retrieval, search-ranking, graph-computing, web-runtime,
     systems-programming, developer-tooling, software-engineering,
     formal-methods, numerical-computing. Keep aliases in a separate field.
- [ ] CE-LANG-01 Extend the existing language-intelligence owner, not a
     second registry. Reconcile canonical IDs, aliases/extensions, grammar and
     package revisions, LSP server/revision, formatter/linter metadata, and
     documentation roots. `treeSitterReady` and `lspReady` require executable
     probes; declarations or package presence alone do not qualify.
- [ ] CE-TOPIC-01 / CE-ALGO-01 Extend existing `.okf` registries only after
     owner reconciliation. Keep topic families (data structures, algorithms,
     concurrency, memory, parsing/AST/IR, indexing, embeddings, ANN, reranking,
     clustering, graph ranking, and related catalog entries) distinct from
     algorithm identities (BFS, DFS, shortest paths, PageRank/HITS, KMeans,
     sorting/searching, top-k, cosine similarity, RRF, HNSW/CAGRA, union-find,
     LRU/LFU). Version aliases, definitions, complexity metadata, and applicable
     domains; catalog membership is not evidence that a source supports it.

#### 2. Request classification and bounded source discovery
- [ ] CE-REQUEST-CLASSIFY-01 Produce a deterministic, revisioned request
     routing classification from the frozen catalogs (domain/topic/algorithm,
     language, source kind, retrieval intent, query shape). Keep these axes
     separate. This may select eligible catalog sources; it does not classify
     unseen page content or authorize acquisition by itself.
- [ ] CE-SOURCE-01 Reconcile and extend DOC-01's source manifest only for
     missing contract fields: source ID, canonical origin, publisher/kind,
     allowed hosts/paths, denied paths, discovery order, bounded driver/limits,
     license/provenance, and topic/domain hints. SearXNG is discovery-only.
- [ ] CE-SOURCE-02 Reuse the existing bounded discovery runner. Produce an
     immutable, deterministically sorted discovery manifest; enforce host/path
     allowlists, URL/page/depth/byte/time limits, canonical URL normalization,
     and duplicate removal. Prefer `llms.txt`, sitemap, Firecrawl map, then
     bounded HTML links. No DB/vector/graph writes and no Graphify invocation.
- [ ] CE-SOURCE-03 / CE-SOURCE-04 Reuse DOC-04 BeautifulSoup and DOC-03
     Firecrawl adapters; do not add `scripts/docs/` crawler peers. BeautifulSoup
     normalizes an already selected page and cannot crawl arbitrary hosts.
     Firecrawl requires explicit catalog limits and path filters; preserve its
     source URL and HTTP status, and never rank by result order. Both emit local
     normalized artifacts only, not canonical-store writes.

#### 3. Normalize, cite, admit, and index
- [ ] CE-SOURCE-05 Reconcile DOC-02/DOC-05 into the page-artifact contract:
     source ID, canonical URL, content/source revision, acquisition run/driver,
     fetch time, content SHA-256, MIME type, title, normalized text/markdown,
     and citation anchors. URL alone is not identity. Retain heading structure,
     code blocks, language hints, anchors, outbound citations, and fetched time.
- [ ] CE-INDEX-01 Admit through the existing canonical docs writer only;
     PostgreSQL owns admitted document/chunk lineage. Every chunk binds source,
     page artifact, content revision, ordinal, and exact citation span. Preserve
     `semantic_768` / EmbeddingGemma for canonical dense vectors.
- [ ] CE-INDEX-02 Treat Qdrant as a rebuildable retrieval projection and
     graph/Neo4j/cuGraph as derived projections. Require exact source/content/
     revision lineage before projecting; no projection creates identity.
- [ ] CE-INDEX-03 Independently read back a bounded sample through URL ->
     page artifact -> canonical chunk -> vector projection -> citation. Reject
     orphan points and chunks whose citation cannot be recovered. Do not infer
     production corpus completeness from the existing pinned-corpus receipt.

#### 4. Post-admission code, AST, and NLP enrichment
- [ ] CE-SNIPPET-01 Extract source-code snippets from admitted page artifacts
     with stable snippet ordinal, source/page identity, exact span or anchor,
     declared and inferred language, confidence, snippet checksum, and heading
     context. Every snippet resolves to its source citation; preserve snippets
     on parser failure. Do not confuse snippets with canonical page identity.
- [ ] CE-SNIPPET-02 / CE-AST-01 Run Tree-sitter only where a live grammar is
     proven; preserve byte ranges and grammar revision. Parse failure or absent
     grammar leaves the snippet as textual evidence. AST facts are derived and
     cannot fabricate symbols, calls, or source spans.
- [ ] CE-LSP-01 Optional LSP enrichment runs only after source admission.
     Bind symbols/signatures/hover/references/tokens to snippet/source hash,
     language, server revision, and configuration digest. LSP is not identity.
- [ ] CE-CLASSIFY-01 / CE-CLASSIFY-02 Classify only admitted page/snippet
     artifacts into independent domain, topic, algorithm, language, and
     framework candidate sets. Start with the deterministic lexical baseline
     using `.okf` aliases, headings, and code metadata; record matched terms
     and source offsets.
- [ ] CE-CLASSIFY-03 Add a model/embedding challenger only against the
     lexical baseline, bound to exact artifact, model/recipe, and taxonomy
     revisions. Retain confidence, alternatives, evidence refs, and producer
     revision. No silent taxonomy mutation or lineage replacement.
- [ ] CE-NLP-01 Extend the existing grounded extraction owner for concepts,
     algorithms, APIs, libraries, data structures, complexity claims,
     requirements, and comparisons. Every assertion carries exact source
     offsets/citations and extractor revision; outputs remain proposals.
- [ ] CE-GRAPH-01 Build documentation relations only from admitted, grounded
     AST/NLP evidence. Require packet/source/revision evidence for every edge;
     reuse the existing docs graph owner and deterministic PageRank, with no
     new graph authority or ungrounded taxonomy-to-packet conversion.

#### 5. MCP ranking, gated acquisition, and replay
- [ ] CE-MCP-01 / CE-MCP-02 Extend the existing tool-selection policy with
     documentation capabilities and query-to-capability features. Use catalog
     and evidence features to rank a candidate tool subset; verify registry and
     tool-schema revisions. Ranking recommends tools, never truth or permission.
- [ ] CE-MCP-03 Keep `requestAcquisition()` behind a fail-closed gate:
     internal evidence is insufficient, the query permits external acquisition,
     and source policy allows the destination. SearXNG discovers; existing
     bounded adapters acquire; admission precedes durable evidence use. Never
     inject acquisition into retrieval fusion or write directly from MCP.
- [ ] CE-MCP-04 Prove the existing `selectMcpToolSubset()` runtime caller
     and selector/registry parity; the current static `tools/list` call is not
     runtime proof. Do not create a second selector/ranker.
- [ ] CE-MCP-05 Prove a bounded `requestAcquisition()` caller and its policy
     receipt; test deny, missing-policy, internal-evidence-sufficient, and
     allowed-acquisition paths without live external writes.
- [ ] CE-E2E-01 Freeze an offline replay (e.g. compare BFS, Dijkstra, and A*
     implementations in Rust and Python): request classification -> source
     selection -> admitted pages/chunks -> citations/snippets -> optional
     AST/NLP -> MCP ranking -> ACE/ContextManifest. No live acquisition.
- [ ] CE-E2E-02 Prove replay identity and citation recovery: same admitted
     corpus, taxonomy, classifier, and tool-policy revisions yield identical
     admitted evidence identities and ordering; `writesPerformed=false`.

**Dependency spine:**
```text
CE-DOMAIN-01/02 + CE-LANG-01 + CE-TOPIC-01/CE-ALGO-01
                         ↓
       CE-REQUEST-CLASSIFY-01 → CE-SOURCE-01 → CE-SOURCE-02
                                                  ↓
                         CE-SOURCE-03/04 → CE-SOURCE-05
                                                  ↓
                   CE-INDEX-01 → CE-INDEX-02 → CE-INDEX-03
                                                  ↓
             CE-SNIPPET-01 → CE-SNIPPET-02/CE-AST-01 + CE-LSP-01
                                                  ↓
              CE-CLASSIFY-01/02 → CE-CLASSIFY-03 + CE-NLP-01
                                                  ↓
                                           CE-GRAPH-01
                                                  ↓
                               CE-MCP-01/02 → CE-MCP-03/04/05
                                                  ↓
                                  CE-E2E-01 → CE-E2E-02
```

Do not crawl or bulk-index before the catalog, request classification, bounded
discovery, and source-artifact contract are frozen. Do not create a second
`.okf` hierarchy, docs table, crawler, classifier, MCP selector, or ranker.
No Firecrawl/BeautifulSoup/Tree-sitter/LSP/SearXNG/MCP component becomes source,
identity, admission, or fusion authority. No Graphify refresh, canonical-store
write, broad external crawl, or live acquisition is authorized by this plan.

**Current workspace / Graphify exact-revision gate (2026-10-06):** an uncached
two-pass capture over the explicit workspace ID `625743d2-092b-4fa8-abe0-9dc094920c80`
read 27,968 sources across 7 repositories and produced snapshot
`sha256:5a27369dd09aae86c4765e3b4dd558c5c2df129188a52b319086b18b0d869f0a`.
Independent live-byte readback matched all 27,968 sources with zero violations.
The derived workspace candidate is
`sha256:97bcf2e78bdd3c77004fbc24950a9ed043214d120b8af0844417d32613aeabbc`;
it remains non-authoritative and `workspaceRevision=null`. The existing
read-only execution census found 36 terminal Graphify executions for this
workspace (34 `COMPLETED`, 2 `ABANDONED`), but zero exact matches for the
captured snapshot; the audit's first blocker is
`NO_TERMINAL_GRAPHIFY_EXECUTION_MATCHES_SNAPSHOT`. Therefore stop without
running or refreshing Graphify. Receipts are confined to
`.tmp/active-goal-20261006/`; this capture is evidence of stable local bytes,
not workspace admission or Graphify lineage. `HYPERRAG-LINEAGE-02/03/04` remain
blocked pending an already-existing exact-snapshot structural-edge execution.

**Independent exact-revision execution recheck (2026-10-06 ~20:00 PDT;
PostgreSQL `REPEATABLE READ READ ONLY`, rollback):** `transaction_read_only=on`;
the live table still has 36 terminal executions. Exact matches for both the
captured source-set digest `sha256:5a27369dd09aae86c4765e3b4dd558c5c2df129188a52b319086b18b0d869f0a`
and the derived candidate `sha256:97bcf2e78bdd3c77004fbc24950a9ed043214d120b8af0844417d32613aeabbc`
are zero. This confirms no terminal execution is bound to either hash; the
candidate's `workspaceRevision` remains null and is not an admitted revision.
No Graphify operation or datastore write was performed.

**Receipt reconciliation:** `.tmp/active-goal-20261006/current-graphify-snapshot-binding.json`
records the same 27,968-source byte capture and zero violations, but reports
`workspaceRevision=null` and compares it with older execution membership for
25,542 sources at the admitted revision `sha256:e24bb…`; that membership is
not an exact match for the current candidate. Its embedded terminal count of
34 is stale relative to the live read-only census of 36 (34 `COMPLETED`, 2
`ABANDONED`). The bounded receipt directory contains no raw structural-edge
artifact for the separately reported 419-edge claim; keep that claim
`NOT_VERIFIED`. These results do not establish an empty HyperRAG corpus: the
lineage denominator is unavailable until an exact-snapshot edge artifact and
qualified endpoint bindings exist. Do not rerun the 55 MB report producer,
refresh Graphify, or infer edge absence from the missing artifact.

**Workspace artifact inventory follow-up (2026-10-06):** a bounded search did
find local AST/call edge JSONL under `.tmp/` and Parquet edge files under
`.tmp/ingest/` and `.tmp/atlas-spectral-live-fixture*/`. The sampled AST edge
records contain paths, symbol/import names, and locations but no sealed
workspace/graph revision binding; the JSONL files are dated 2026-05-29 and the
Parquet paths are ingest/fixture artifacts. They are historical diagnostics,
not the missing 419-edge receipt or exact-snapshot evidence. The separate
`docs/reports/ast-entity-prefill-graphify-v1.jsonl` sample labels rows
`CANDIDATE`, uses `source_revision=workspace:0`, and has null canonical symbol
IDs; it cannot qualify packet incidence. No artifact was generated or changed.
An exact-phrase/count search across `.tmp/`, `docs/reports/`, and
`scripts/atlas/` found no independent `419 spanned edges` or `40/40 local`
receipt; the only match was this ledger's prior reconciliation. This bounded
search does not prove the artifact never existed, but it leaves the claim
unsubstantiated in the current workspace.
An archived workspace snapshot also contains
`memory/packets/atlas-graph-edges.jsonl` (717 rows: `USES_SOURCE_REF`,
`SUPPORTS_FEATURE`, `USED_ROUTE`, `HAS_FEATURE`, and `IN_CLUSTER`). It is a
packet-feature/route projection, not the AST structural-edge cohort. The
current `prove-structural-edge-target-replay-v1.mjs` reads
`docs/reports/current-structural-edge-artifact-plan-v2.json`, whose recorded
selection is empty, and writes a tracked report; it cannot recover the claimed
cohort and was not run. The original 419-edge artifact/receipt remains
unrecovered. Existing neighboring reports are also distinct, older runs:
`current-structural-edge-artifact-plan-v1.json` records 7 sources, 23 nodes,
and 12 non-authoritative edges at workspace revision
`sha256:b19b04…`; `structural-edge-target-replay-v1.json` is one LSP
`CALLS` resolution at workspace revision `sha256:55edaa…`, not packet endpoint
resolution; `current-structural-edge-resolution-v1.json` reports zero
unresolved edges at `sha256:f476b4…`. None matches the fresh snapshot or
establishes packet incidence. The generated 2026-09-23 workboard text reports
440 nominations with 353 AST/span/tree-node matches and 87 source-only rows.
The direct `current-structural-symbol-resolution-v1.json` receipt instead
reports 461 nominations, all 461 `sourceOnly`, zero `astMatched`, zero
`treeBound`, and status `READ_ONLY_BLOCKED` against expected workspace revision
`sha256:e2e805…`. This discrepancy is unresolved; neither report emits
admitted Graphify edges. Treat the nominations as extraction/resolution
observations only, not edge incidence.

**Fresh edge/endpoint census (2026-10-07; PostgreSQL
`REPEATABLE READ READ ONLY`, verified `transaction_read_only=on`, explicit
`ROLLBACK`):** current counts are `graphify_edges=0`,
`graphify_symbols=73,309`, `graphify_files=26,014`, and
`atlas_packets=61,718`. The current `graphify_edges` schema has source
revision, symbol endpoint IDs, predicate, unresolved-target text, and evidence
span, but no `workspace_revision` or `graph_revision` columns. With zero edge
rows, endpoint-resolution and snapshot-qualification rates remain
`NOT_MEASURABLE`; this does not mean HyperRAG is empty. No report or datastore
write was performed. The existing endpoint resolver's exact acceptance path
requires a resolved `objectStableSymbolKey` (and no `unresolvedTarget`), one
matching source and target `graphify_symbols.stable_symbol_key` each under the
edge workspace revision, each bound to exactly one `graphify_files` row and
one `atlas_packets` row with matching source ref/source revision and byte-span
coverage; the subject must additionally match the edge's source ref/revision.
Both packet rows must match `workspace_revision_key`, followed by canonical
packet-key readback. Because there is no current edge cohort, the
specific target-side failure class cannot be identified from live data; do not
change the extractor or edge schema on this evidence. The 419-edge artifact
and receipt remain `NOT_VERIFIED`; Graphify refresh and incidence writes stay
unauthorized.

**Independent live recheck (2026-10-07 20:33 UTC):** repeated the table counts
and revision-column census in a `REPEATABLE READ READ ONLY` transaction,
verified `transaction_read_only=on`, and rolled back. Results remain
`graphify_edges=0`, `graphify_symbols=73,309`, `graphify_files=26,014`,
`atlas_packets=61,718`; `graphify_edges` still has neither `workspace_revision`
nor `graph_revision`. This confirms the existing `BLOCKED / NOT_MEASURABLE`
classification only; no report, schema, or datastore write occurred.

**Bounded artifact recensus (2026-10-07):** the named
`docs/reports/structural-edge-target-replay-v1.json` is a single `CALLS`
compiler/LSP replay from 2026-08-29 bound to workspace
`sha256:55edaaadab0cef724593287c7c908dad6cdc1b25039a752a6b5dab2c0c44fac9`;
it is not the claimed 419-edge cohort. The current structural-edge plan v2
reports `sourceCount=0`, `edgeCount=0`, and
`CURRENT_STRUCTURAL_EDGE_PLAN_INCOMPLETE`; its 2026-09-14 resolution report
has empty counts, and the 2026-09-15 contract has `graphRevision=null` and
zero edges. None supplies the missing 419 artifact/receipt or a target-snapshot
endpoint denominator. Keep structural-edge evidence `BLOCKED /
NOT_MEASURABLE`; do not infer HyperRAG is empty, refresh Graphify, or write
incidence.

**Structural artifact manifest recheck (2026-10-07; filesystem read-only):**
`docs/reports/current-structural-graph-artifact-v2/manifest.json` identifies
the adjacent 1,334-edge artifact as `NON_PRODUCTION_DERIVED_ARTIFACT`, with
`candidateSnapshotRevision=null`, `ordinalMapChecksum=null`, and
`canonicalAuthority=false`. It carries an internal `graphRevision`, but that
does not bind node ordinals to canonical packet identities or prove the
claimed 419-edge cohort. The separate plan-v2 receipt remains empty at
workspace `sha256:f476b4a6...`; its zero denominator is not endpoint evidence.
No artifact was modified or replayed, and no Graphify refresh was run.

**Embedding runtime metadata recheck (2026-10-07; GET-only):** Ornith's
`http://127.0.0.1:8090/v1/models` advertises `ornith-1.5-9b`, confirming the
chat model ID only; no generation request was made. The strict embedding
runtime at `:8081/v1/models` refused the connection. Ollama `:11434/api/tags`
lists `embeddinggemma:latest` (twice), but `:11434/api/ps` lists no resident
models. The separate `:8097/health` response says `status=healthy`,
`model_loaded=true`, and `device=cpu`, but omits provider, model ID, artifact
revision, dimension, and build identity. That response shape does not match
the checked-in Go health handler, which exposes those fields and derives
loaded state from a runtime readback; therefore it cannot independently bind
the running service to the checked-in implementation or model artifact.
Classify active EmbeddingGemma runtime binding as `RUNTIME_BINDING_PARTIAL`,
not proven. No `/ready` call (it performs an embedding warmup), embedding
request, model inference, cache operation, persistence, service restart, or
write was performed. Keep semantic persistence and query/document parity
closed pending an independently measured artifact/runtime receipt and
per-call tokenizer/input-policy lineage.

The `:8097` listener is Docker's `legal-ai-go-embedding` container, using
image `deeds-web-app-go-embedding-service` with image ID
`sha256:431ddc0acb6fb8252b003fb514727f2fee9dad6b81735a1cf485dc3d98617fd2`
(started `2026-10-07T15:35:48.7946429Z`). Its OCI revision, version, and
created labels are empty, so the image cannot currently be tied to the checked-
in Go source revision. This explains neither the stale health response nor
proves a defect, but reinforces that the service's `healthy/model_loaded`
fields are insufficient for active model binding.

The same container's selected runtime configuration contains only
`EMBED_MODEL=embeddinggemma:latest`; `EMBEDDING_SERVICE_BUILD_REVISION`,
`EMBEDDING_TOKENIZER_REVISION`, `EMBEDDING_INPUT_POLICY_REVISION`, and
`EMBEDDING_CONTENT_SELECTION_REVISIONS` are unset. The checked-in strict
capability resolver requires a SHA-256 build revision, a qualified tokenizer
revision, and configured/matching input-policy and content-selection
revisions. Thus the live container configuration cannot pass that strict
  capability gate; this conclusion is from the exact environment plus source
  preconditions, not an attempted `/embed/v2` request. `docker-compose.yml`
  declares defaults for policy/selection but the running container does not
  contain those values. No rebuild or restart was attempted.

**Follow-up runtime metadata check (2026-10-07; GET-only):** `:8081/health`
actively refused the connection; `:8097/health` still returned only the
legacy `healthy` / `model_loaded=true` / `device=cpu` shape; and
`:8090/v1/models` advertised `ornith-1.5-9b`. This confirms the advertised
chat model ID only and does not prove an inference call or embedding-runtime
binding. No Ollama endpoint was queried in this follow-up. No embedding
request, model inference, service restart, cache operation, persistence, or
write was performed. Keep semantic runtime/recipe convergence blocked and
OpenWiki generation eligibility separate from the embedding gate.

**Container deployment cross-check (2026-10-07):** read-only `docker inspect`
still reports `legal-ai-go-embedding` as running/healthy on image
`sha256:431ddc0acb6fb8252b003fb514727f2fee9dad6b81735a1cf485dc3d98617fd2`.
Its environment contains `EMBED_MODEL=embeddinggemma:latest` and the legacy
service settings, but none of the strict build, tokenizer, input-policy, or
content-selection revision variables. The checked-in Compose defaults do not
describe this already-running container's actual environment. Treat this as
deployment/source drift; do not recreate or restart it without authorization
and qualified artifact/tokenizer receipts.
The isolated `go test ./...` suite for the checked-in embedding service passed
(cached); this verifies source-level tests only and does not identify or update
the already-running container image.

### Embedding image source-build identity (2026-10-07)

- Updated the existing Go embedding service Docker build to hash its Go source,
  module manifests, and Dockerfile, then linker-inject that SHA-256 as
  `compiledServiceBuildRevisionV1`. The existing `/health` response exposes
  this compiled value as `service_build_revision`; strict capability
  resolution uses it and rejects a conflicting configured override. An
  environment-only revision remains a test/development fallback only when no
  compiled digest exists.
- `go test -count=1 ./...` passes, including health response coverage. A
  targeted linker-injection test also passes with a deterministic SHA-256
  value. The current running container was not rebuilt or restarted, so its
  runtime image/readback remains the previously observed legacy instance.
- This closes only source-build identity for a future image. Independent
  tokenizer/model-artifact binding, active `/embed/v2` deployment, per-call
  recipe lineage, query/document parity, and canonical persistence remain
  unproven; semantic persistence stays closed. No model call, cache/database
  write, image build, or service restart was performed.

### Model receipt independent readback (2026-10-07)

- Added `scripts/atlas/verify-embedding-model-receipt-readback-v1.mjs`, a
  stdout-only verifier separate from the receipt producer, plus focused tests.
  It reads the existing receipt, independently hashes the configured in-repo
  GGUF artifact, and uses GET-only runtime diagnostics; it does not call an
  embedding endpoint or rewrite the producer's shared output.
- Focused tests pass 4/4. The independent artifact readback confirms 621,867,360
  bytes and SHA-256
  `bc843658e96d2e9cc7c3402332b158f0cc4f73e61b23cef9a41acee1c0d372b7`, and
  the receipt records 768 dimensions and tokenizer revision/checksum.
- Classification remains `ARTIFACT_PROVEN / RUNTIME_BINDING_PARTIAL`, while
  `MODEL-RECEIPT-READBACK-01` remains `NOT_PROVEN`: the receipt lacks explicit
  `modelId`, pooling, producer revision, and per-call tokenizer/input-policy
  revisions; runtime checks did not prove the active artifact checksum
  binding. Ollama reported zero loaded models, and the strict `:8081` model
  endpoint was unreachable during this readback.
- No producer rerun, model/embedding call, service restart, cache/database
  write, or semantic persistence was performed. Keep semantic persistence
  eligibility closed pending the complete child verification gate.

### PostgreSQL and structural-edge live readback (2026-10-07)

- Read-only Docker/PostgreSQL checks observed `legal-ai-postgres` running and
  healthy; `pg_isready` accepts connections. A direct read-only query against
  `legal_ai_db` reports PostgreSQL `180004`, `pg_is_in_recovery() = false`,
  and observation time `2026-10-07T18:51:43.392519+00:00`.
- The same live census reports `public.graphify_edges = 0` rows, columns
  `edge_id`, `workspace_id`, `subject_symbol_id`, `predicate`,
  `object_symbol_id`, `unresolved_target`, `evidence_kind`, `evidence_span`,
  `confidence`, and `source_revision`; there is no `workspace_revision` or
  `graph_revision`. `public.atlas_hyperedges` has 62,802 rows. Correction:
  `public.hyperedge_incidence` is not the schema's incidence relation; the
  actual member table is `public.atlas_hyperedge_members`.
- A follow-up `BEGIN READ ONLY` census at
  `2026-10-07T18:53:25.126957+00:00` confirms 61,718 `atlas_packets`, 62,802
  `atlas_hyperedges`, 125,604 `atlas_hyperedge_members`, 0 hyperedges with a
  nonblank `packet_key`, and 0 member rows whose `member_id` joins to
  `atlas_packets.packet_key`. `atlas_ontology_linked_tuples` and
  `atlas_ontology_tuples` both contain 0 rows; `graphify_edges` remains 0.
  The transaction ended with `ROLLBACK`.
- **Independent current edge-denominator replay (2026-10-07 21:10:10 UTC):** a new explicit `REPEATABLE READ READ ONLY` transaction again observed `transaction_read_only=on`, `public.graphify_edges=0`, and no `public.atlas_packet_incidence` relation; it ended with `ROLLBACK`. This confirms `BLOCKED / NOT_MEASURABLE` for the edge gate; endpoint and incidence rates remain undefined, not zero. No Graphify refresh or write occurred.
- This is current database health and schema/count evidence only. It does not
  prove startup `57P03` recovery behavior, repair suppression, or a qualified
  structural-edge cohort. Keep edge admission `BLOCKED / NOT_MEASURABLE` and
  HyperRAG `NOT_ADMITTED`; zero packet joins do not prove an empty relationship
  population. Do not alter the schema, backfill, refresh Graphify, or create
  incidence.
- **Read-only follow-up (2026-10-07 22:00 UTC):** a fresh
  `REPEATABLE READ READ ONLY` query confirmed `transaction_read_only=on`, both
  relations `public.graphify_edges` and `public.atlas_hyperedges` exist, and
  `graphify_edges` still has 0 rows. Its only revision-related columns are
  `source_revision` and `workspace_id`; `workspace_revision` and
  `graph_revision` remain absent. PostgreSQL container health, `pg_isready`,
  and `/api/health/ready` all currently pass. This does not exercise startup
  `57P03` or repair suppression.
- **Fresh read-only edge census (2026-10-07T23:04:08Z):** an explicit
  `REPEATABLE READ READ ONLY` transaction reported `transaction_read_only=on`,
  `public.graphify_edges=0`, `public.atlas_hyperedges=62,802`, and no
  `public.atlas_packet_incidence` relation. Current `graphify_edges` columns
  remain limited to legacy identity/edge fields plus `workspace_id` and
  `source_revision`; `workspace_revision` and `graph_revision` are absent.
  The transaction ended with `ROLLBACK`. Endpoint and incidence rates remain
  `NOT_MEASURABLE`; the 62,802 hyperedges are not evidence of a qualified
  structural cohort. No artifact was recovered, and no refresh, DDL, or write
  was performed. Keep edge admission `BLOCKED / NOT_MEASURABLE` and HyperRAG
  `NOT_ADMITTED`.
- **Independent edge census recheck (2026-10-07T23:36:18Z):** a fresh
  `REPEATABLE READ READ ONLY` transaction again observed
  `transaction_read_only=on`, `public.graphify_edges=0`,
  `public.atlas_hyperedges=62,802`, and no `public.atlas_packet_incidence`
  relation; the transaction ended with `ROLLBACK`. The observed legacy edge
  columns are `edge_id`, `workspace_id`, symbol endpoints, predicate,
  unresolved-target/evidence fields, confidence, and `source_revision`; there
  is no `workspace_revision` or `graph_revision`. Endpoint and incidence
  rates remain undefined (`NOT_MEASURABLE`), not zero. This confirms
  `BLOCKED / NOT_MEASURABLE` and HyperRAG `NOT_ADMITTED`; it does not prove an
  empty relationship population. No Graphify refresh, DDL, or store write.
- **Embedding runtime distinction (2026-10-07 22:00 UTC):** Ollama
  `/api/tags` lists `embeddinggemma:latest`, while `/api/ps` returns no
  resident models. The app readiness route checks only `/api/tags`, so its
  `ollama.ok=true` means API reachability, not model residency. The live
  `legal-ai-go-embedding` container's `/health` and `/stats` claim loaded
  status, but `/ready` returns 404 and its July 29 image predates the current
  source; the status is not an active runtime-binding proof. No model request,
  container restart, or rebuild was performed.
- The current source classifier and error-logging caller suppress startup and
  retryable database failures before creating an `error_logs` row; fixtures
  cover this path, but no live `57P03` or repair event was induced. Updating
  this ledger advances the OpenSpec workspace revision, so earlier receipts
  remain evidence for their recorded revision, not the newly edited snapshot.
- **PacketKeyV2 live owner/collision census (2026-10-07 22:06 UTC; `REPEATABLE READ READ ONLY`):** the existing `audit-packet-key-v2-legacy-population-v1.mts` wrote only to `.tmp/goal-cache-alignment/packet-key-v2-census-20261007T220615Z.json` (SHA-256 `a033db95e2c001f689950c5efc526d7a6e96a710707ab9e8a68498b79a7104e8`). Of 61,718 packet rows, 17,399 had unique repository membership and were V2-derivable; those produced 17,399 distinct V2 keys and 0 collisions. This is a collision-free qualified subset, not proof for the 44,256 rows without source membership, 61 `rpc_method` rows, 1 `cluster-summary` row, or 1 rejected source ref. The census classified 17,301 `packet:<12hex>` storage rows and 98 `ace:packet:` rows; the alias table has 3,294 rows, all `PREFIX_DIVERGENCE_ACE_PACKET`, so this is not complete V2 alias-coverage proof. Alias metadata: source-key uniqueness and reverse lookup are present; canonical-target uniqueness and active/inactive semantics are absent; an FK prevents pointing at an unstored packet key. No writes/schema changes occurred. Keep PacketKeyV2 full-population admission gated on source-membership reconciliation and alias coverage; this ledger update makes the recorded code/workspace snapshot historical.
- **Fresh PacketKeyV2 owner/collision census (2026-10-07T23:12Z; read-only):** reran the existing audit with output restricted to `.tmp/goal-workboard-refresh/packet-key-v2-census-20261007T231233Z.json`; SHA-256 `2bca48a9967b499068c0344525d61666c16d12d3b85558488954653b8763284a`. Independent readback verified `READ_ONLY`, `writesPerformed=false`, schema, 61,718 packet rows, 17,399 uniquely V2-derivable rows and distinct keys, and zero collisions. The unresolved population remains 44,256 without any Graphify execution membership, 61 `rpc_method`, 1 `cluster-summary`, and 1 source-ref rejection. The 3,294 aliases remain `PREFIX_DIVERGENCE_ACE_PACKET`; a collision-free subset does not prove complete alias coverage or V2 admission. No DDL/data writes occurred; full-population admission remains blocked.
- **Fresh PacketKeyV2 census recheck (2026-10-07T23:37Z; read-only):** reran `audit-packet-key-v2-legacy-population-v1.mts` with output `.tmp/goal-workboard-refresh/packet-key-census-20261007T163738272.json`; independent JSON readback reports schema `atlas.packet-key-v2-legacy-population-census.v1`, `mode=READ_ONLY`, `writesPerformed=false`, 61,718 packet rows, 17,399 derivable rows/distinct keys, and zero canonical collisions. The remaining 44,256 rows have no execution membership; all 3,294 aliases remain `PREFIX_DIVERGENCE_ACE_PACKET`. Artifact SHA-256: `129db32a883e26b62432c3dcc62f7fbf3e8e016676b29ccefa919fbd81300165`. This confirms only the derivable subset is collision-free; full-population identity/alias admission remains blocked. No DDL or data writes occurred.
- A separate aggregate packet-key census in `BEGIN READ ONLY` at
  `2026-10-07T18:53:54.324893+00:00` found 61,718 packet rows, no null/blank
  keys, 61,718 distinct nonblank keys, and zero duplicate groups/extra rows.
  PostgreSQL reports unique indexes on both `packet_id` (primary key) and
  `packet_key` (`atlas_packets_packet_key_key`). This proves current-table
  uniqueness only; it does not prove source/workspace revision qualification,
  complete expected-source coverage, or absence of rows skipped by older
  conflict-ignoring writers. The existing packet-write admission owner and
  revision/collision guards remain in force; no writer or schema was changed.
# 2026-10-13 reranker default alignment (source-only)

- `python/parent_atlas_neural_router/train_tool_cross_encoder.py` previously defaulted to `cross-encoder/ms-marco-MiniLM-L-6-v2`. This is a reranking cross-encoder, not the 384-D MiniLM embedding model, but it was an implicit model selection inconsistent with the active serving reranker. The default now matches `scripts/reranker-sidecar.py` (`mixedbread-ai/mxbai-rerank-base-v2`); `--model` remains available for an explicit experiment. No training, download, or model promotion was performed. This does not establish the training script is invoked or the selected model is quality-qualified for tool routing.
## Canonical-state correction — 2026-10-14

- Canonical dense representation is `semantic_768` (EmbeddingGemma, 768-d). The 384 representation is retired from active retrieval; 384 references above are historical and are not current canonical claims.
- Latent/MRL facts (code is authoritative; root `CLAUDE.md` "Autoencoder latents"): `z128` is a learned bottleneck, not a slice of `z256`; `z64 = normalize(z128[:64])`; MRL prefix `v_k = normalize(v_768[:k])`. Existing `latent_128` rows described as a slice of `latent_256` must be re-verified before citation.
- Parity canonical contract is `codebase_chunks_768_v2`; `codebase_chunks_768` is legacy.
- This note changes no database, Qdrant, or runtime state.
