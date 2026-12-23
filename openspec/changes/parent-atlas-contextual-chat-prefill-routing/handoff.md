# Codex and Claude Code implementation guide

**Start with CHAT-01.** The first deliverable is a caller map and failing regression cases for the JSON and streaming routes. The goal is a browser-visible answer to “Which DSPy pages did Firecrawl capture, what is missing, and which open task addresses it?” A correct answer may abstain. It must distinguish a missing capture from an unmeasured inventory and link only evidence that the actor may see.

## Pick up work

1. Inspect the current checkout and any nested agent rules. Use the [task ledger](tasks.md) and [design](design.md) with the [acceptance scenarios](specs/contextual-chat-delivery/spec.md). The same section letter identifies the requirement for each task.
2. Use the repository's logical ID plus block revision, not a line number or an OpenSpec display index. Check dependencies in the raw WFU comments or run the verifier below. The dependency list is a planning aid. It never grants write or scheduler authority.
3. If both tools are active, record the task ID, base SHA, owned paths and next test in the existing worktree handoff. Use one editor per shared file. Re-read changed contracts before joining work. Have the other tool replay the failure and compare evidence independently when available.
4. Work in small reviewed changes. Record a redacted receipt per gate. Keep unproven live criteria open. Follow the existing controlled task update process and leave unrelated checkboxes untouched.

## Execution order and owners

| Work | Start from | Observable exit |
| --- | --- | --- |
| A · 01–05 | Current routes, lockfile, runtime settings, Graphify status, Caddy and queue inventory | Caller map, current observations, unknowns, target budgets |
| B · 06–11 | JSON and stream handlers, hooks, verified-context runtime, protected tRPC | Both routes agree on actor scope, refusals and admitted evidence |
| C · 12–21 | EG2, feature snapshot, source and current task readers, graph and manifest owners | Stable ranked citations and an exactly-once handoff. CHAT-18 also needs CHAT-39 |
| D · 22–27 | Admin server load, Svelte runes, RPC and revisioned ACE cache | No duplicated hydration read, authorized warm hit and stale miss |
| E · 28–34 | PostgreSQL outbox, queue-worker.ts, RabbitMQ and existing job SSE pattern | A restarted consumer produces a single durable result and replay respects access |
| F · 35–42 | simdjson bridge, 13D owner, CSR and ATen helpers | Golden outputs, error metrics and real fallback labels |
| G · 43–47 | AtlasCustomRpcPacketV1 and selected live Protobuf service | One correlated business result plus rejection and cancellation proof |
| H · 48–52 | Mounted gateway, llama provider and browser reader | First byte, first token, abort and resume measured on H3 and H2 |
| I · 53–59 | Existing DocCorpusPanel, read model and admin APIs | Inspect source receipts, coverage gaps, cited graph and task |
| J · 60–62 | Daily Graphify and OpenSpec workboard, reviewed offline evaluation | Immutable snapshot diff and held-out comparison |
| K · 63–67 | Authorized browser, worker, datastore and model readbacks | Cold, warm, stale, failure and rollback evidence reconciled |
| L · 68 | Optional TRT-LLM evaluation | Independent report with no effect on baseline acceptance |

After CHAT-01, start the transport inventory and fixture baseline independently. After CHAT-08, scoped rendering, cache design and durable job contracts can proceed alongside provider wiring. Run the CPU reference early. A blocked live source owner prevents CHAT-63 even if fixtures pass. CHAT-67 joins the complete delivery including the admin and offline evaluation report. CHAT-68 is separate.

## Existing contracts to keep

- [Transport and memory boundaries](../parent-atlas-transport-memory-boundaries/tasks.md) owns QUIC-RPC-01, RPC-PACKET-PROTO-01 and AGENT-WORKFLOW-E2E-01. Cross-link observed results. A chat proof alone cannot close broader agent workflows.
- [Prefill routing and residency](../parent-atlas-prefill-routing-residency-convergence/tasks.md) records DAG-01 through DAG-12 and GPU-PT reference work. Reuse the validated primitives and explicitly reconcile the older manifest with ContextManifestV2.
- [ACE cache correctness](../parent-atlas-ace-bitfrost-cache-correctness/tasks.md) owns identity and checksum rules. [EG2 and symbol pipeline](../parent-atlas-eg2-mrl-symbol-reranker-pipeline/tasks.md) tracks DOC-13.E and source binding. Inspect current receipts before attempting live qualification.
- [Workboard utility](../parent-atlas-workboard-feature-utility-fabric/tasks.md) owns task evidence and daily board integration. [Retrieval and algorithm taxonomy](../parent-atlas-retrieval-lod-algorithm-taxonomy/tasks.md) records numerical and native proof boundaries. Reuse the same current identities.

## Checks from repository root

The first block is read-only with respect to application data. Use the installed OpenSpec CLI. The planning check was exercised with version 2.4.2.

```sh
git status --short --branch
git rev-parse HEAD
openspec validate parent-atlas-contextual-chat-prefill-routing --strict --no-interactive
openspec instructions apply --change parent-atlas-contextual-chat-prefill-routing --json
node openspec/changes/parent-atlas-contextual-chat-prefill-routing/verify-plan.mjs
rg -n 'verifiedContextService|createVerifiedContextRuntimeV1|hashQuery|trace.saved|chat.context|/v1/chat/completions' sveltekit-frontend/src
rg -n 'service |rpc |AtlasCustomRpcPacketV1' -g '*.proto' -g '*rpc-packet*.ts' -g '!**/archived/**' -g '!**/archive/**'
```

Run the following focused checks in a configured checkout during implementation. Inspect local scripts before use. Add tests for the actual changed handlers, worker, generated RPC bindings and browser flows. Run service-specific suites in the selected implementation directories. A filtered run with no tests is a failure.

```sh
node scripts/atlas/graphify-daily-discovery-v1.mjs status
npm --prefix sveltekit-frontend ls @sveltejs/kit svelte --depth=0
npm --prefix sveltekit-frontend run check:fast
npm --prefix sveltekit-frontend run test -- run search.verified-context.spec.ts atlas-custom-rpc-packet-v1.spec.ts query-rank-observation-payload-v1.spec.ts DocCorpusPanel.ssr.spec.ts evidence-job-events.route.spec.ts
npm --prefix sveltekit-frontend run atlas:simdjson:tensor:test
npm --prefix sveltekit-frontend run graphify:daily:helpers:test
```

### Concrete fixture requirements

Use the repository's `sveltekit-frontend/src/lib/atlas-feature-definitions-v1.ts` and `lib/server/atlas/features/query-rank-observation-payload-v1.ts` under the frontend source root. Compare TypeScript, Python and native projections byte for byte where exact, and within a predeclared tolerance for float reductions. Dense bits require query-vector provenance and matched representation. Keep absent entries distinct through storage, mask expansion and rendering.

| Fixture | Expected output |
| --- | --- |
| All 13 features measured | 8191, hex 0x1FFF, little-endian FF 1F |
| Bits 6, 7 and 8 unavailable | 7743, hex 0x1E3F, little-endian 3F 1E, ten present |
| Only explicit symbol hit measured as zero | 512, hex 0x0200, little-endian 00 02, one present |
| High bit set | 0x2000 fails before compute |
| Equal scores at ordinals 7 and 2 | Ordinal 2 first under the agreed tie rule |
| CSR offsets [0, 2, 2, 3] and three valid columns | Three rows with an empty middle row. Final offset 4 fails |
| Three distinct official pages of four, one duplicate, all other dimensions complete | 95 out of 100. Remove the OAK denominator and return a null total with 10 unknown weight points |

### Evidence to return

Keep a separate run directory under `.tmp/review/contextual-chat/<run-id>/` using existing receipt schemas. Return the exact command, exit code, changed files and redacted results. Include the six agent handoff fields `likely_cause`, `evidence`, `patch_targets`, `safe_next_command`, `smoke_command` and `report_path`. Identify the next open task, unmet prerequisite, test scope and rollback outcome.

For CHAT-63–67 correlate the request, job, attempt, event cursor, RPC execution and manifest digests. Compare authorized source IDs and task revision against independent PostgreSQL readback. Show actual negotiated protocols, cache decisions, parser and compute backend, status, first-event and first-token times, counts, p50/p95 and memory with sample size and hardware. Exclude secrets, prompt bodies, case content, raw tensors and private reasoning. Report missing live observations as blocked or unmeasured. Never substitute a health response or mock for a business result.
