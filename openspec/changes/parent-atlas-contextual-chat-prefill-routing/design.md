# Contextual chat delivery design

## Context and ownership

Source review at `2dd9a56d990e28d4465cafd048d94b53466a17c0`. Paths below use `sveltekit-frontend/src/` unless explicitly rooted. Recheck the deployment and selected checkout. A source finding is not a live observation.

| Boundary | Source finding | Implementation decision |
| --- | --- | --- |
| UI and RPC | The frontend declares Kit ^2.0.0. Its config enables tracing and instrumentation. `lib/graph/graph.remote.ts` wraps an HTTP call. | Keep Kit 2, Svelte 5 runes, Bits UI and current styling. Prove any remote function with the locked version, enabled options, a real server export and a built round trip. Use existing protected tRPC or routes otherwise. |
| Request scope | `hooks.server.ts` supplies a PostgreSQL authorizer but omits the providers bundle to `createVerifiedContextRuntimeV1`. The configured runtime can refuse with `VERIFIED_CONTEXT_PROVIDERS_NOT_CONFIGURED`. | Supply server-owned ports once. Share the injected service with `lib/server/trpc/routers/search.ts` and chat. Keep hooks free of body parsing, crawls and GPU work. |
| JSON chat | `routes/api/chat/+server.ts` can insert raw tool results, enqueues with a shared api-chat session and releases a lease in the error path. | Preserve input aliases and output keys. Require scoped evidence for contextual mode, bind conversation ownership, audit lease semantics and release only the acquired lease in cleanup. |
| Streaming | `routes/api/chat/stream/+server.ts` hashes the query, uses a query-derived temporary file, passes upstream bytes through and emits a synthetic trace event. GET delegates to POST. | Remove shared temporary handoff and query-only reuse for scoped work. Frame application events explicitly. Migrate prompt-bearing GET clients to POST and use GET only for authorized replay after cutover. |
| Data | `lib/server/atlas/docs/doc-intelligence-read-model.ts` already distinguishes authority, term hits, versions, FTS and dense discovery. | Extend that model, the existing admin APIs and `routes/(app)/admin/atlas/DocCorpusPanel.svelte`. Keep reference captures and admitted document revisions distinguishable. |

## Goals and non-goals

Ship one authenticated, observable vertical slice before optional acceleration. Preserve ordinary chat when contextual mode is disabled and keep case evidence separate from engineering administration. A refused contextual request cannot silently become ordinary chat. No competing RPC framework, job broker, ontology, ranker or durable memory store. No SvelteKit 3 migration or runtime training.

## Decisions

### 1. Bind before retrieving or reusing

SSR returns a private, redacted view with snapshot revision, observation time, capabilities and authorized IDs. Hydration reuses it once. A changed workspace, case, role, session, conversation or revision cancels the old request, drops that view and ignores late events. Never put user data in shared module state, public HTML caches or prompt-bearing URLs.

Each accepted turn gets one request ID, one bounded validation pass and one redacted observation. Tie retries to a separate scoped idempotency key and canonical input digest. Validate caller-provided selectors against the actor and fetch allowed history server-side. Disallow client system messages, grants, cache identities, tool results and provider overrides. Preserve the strict verified request shape, including topK 1–10 and an exact task key plus revision for implementation requests. Enforce case access independently of workspace membership. Re-read grants and authority before inference and disclosure, including cached and resumed results.

Use `lib/server/atlas/execution/verified-context-runtime-v1.ts`, `verified-context-service-v1.ts`, `verified-eg2-context-ports-v1.ts` and `resolve-feature-snapshot-port-v1.ts`. Check the actual factory signatures before composing. Resolve query representation, scoped top-K inputs, feature admission, tokenizer, prompt template, instructions, synthesis revision and environment. A successful readback without admission remains blocked. The service keeps immediate context and manifest in process-local WeakMaps. Consume each once from the original response. A deserialized receipt cannot recover them. A worker must reauthorize and rehydrate through an admitted artifact reader or rerun the service.

### 2. Cache only reproducible context

Separate the pre-lookup fingerprint from the final artifact checksum to avoid a circular key. Derive the fingerprint from a canonical, versioned serialization of the effective visibility scope, actor, workspace, case, conversation/history digest, query, mode, topK, selected task revision, source cohort, corpus, ontology, graph, feature ABI, ordinal map, embedding recipe, retrieval policy, tokenizer, prompt, adapter, model revision and budget. Include explicit absent values only for permitted optional lanes. Never infer an unknown required revision.

Resolve a trusted manifest reference by fingerprint, then verify the full identity, expiry and independent packet digest. Reuse `lib/server/cache/ace-packet-cache.ts` revisioned helpers with checksum verification enabled. Bind scope outside the key builder if its current schema lacks a dimension. A mutable lookup hint alone grants nothing. Validate packet shape and source membership, then create a fresh request-bound handoff. `lib/server/cache/rpc-cache.ts` is for eligible read results. Keep RPC, compiled prefill, SSR and llama-server KV lifetimes separate.

On a miss, coalesce only identical authorized work. Bound lock waits, use owner tokens, release by compare-and-delete and recheck revisions before publishing. Commit the admitted reference before advertising a hit. Cache outages may bypass reuse while authority is healthy. Missing authority blocks contextual inference. Never persist raw KV, tensors, hidden reasoning or unapproved prompts in Valkey.

### 3. Execute the prefill DAG

1. Bind authority, task and context identity. Verify current source membership, exact byte ranges and input digests. Keep DOC-13.E blocked until the owning proof succeeds. No relabeling old rows.
2. In a bounded pool under one deadline, request Go/SearchRuntime candidates, permitted task references, concept seeds and the admitted graph snapshot. Classify required and optional branches before execution. Abort siblings on mandatory failure. A missing optional feature clears its bit and records a reason.
3. Join candidates to PostgreSQL evidence in a consistent snapshot. Verify the EG2 representation and actual lexical producer. Treat Qdrant and Turbo8 as projections of the same dense lane. Use explicit ontology IDs and approved predicates. Expand only role-bound hyperedges incident to qualified seeds with member, hop and time caps. Graphify, Neo4j and KAG supply context without creating source identity or an extra vote.
4. Rank once with the existing model and presence mask. Preserve stable ordinal ties. Compile token-bounded ACE cards, logical links, citations and ContextManifestV2. Budget instructions, allowed history, evidence, tool overhead and reserved response tokens with the serving tokenizer. Trim by whole evidence units and abstain if required support is lost.
5. Recheck the selected model via the configured llama-server model list and properties. Ornith is the repository preference pending live identity. EG2 is a separate embedding owner. Send admitted text only, treat retrieved text as untrusted data and verify emitted citation IDs against the manifest. Record model, timing, terminal state and actual persistence acknowledgements.

### 4. Distinguish interactive and durable work

| Operation | Proposed contract to reconcile with current clients |
| --- | --- |
| Short turn | Existing JSON or POST SSE. Abort cancels pending retrieval, RPCs, upstream reader and inference, then releases owned resources. |
| Deferred turn | Explicit client capability selects HTTP 202 after the authorized job and existing PostgreSQL outbox entry commit together. Return opaque job ID, status and replay locations. Same key and input return the existing job. Conflicting input returns 409. |
| Worker | Reuse RabbitMQ publication and queue worker. Valkey may coordinate expiring leases. Fence durable transitions with an attempt generation. Acknowledge delivery after terminal commit or durable retry scheduling. Never substitute a detached promise or inline fallback for accepted long work. |
| Progress | Authorize the exact job on connect, replay and delivery. Sequence by monotonic per-job event_seq. UUID eventId is identity only. Resume strictly after Last-Event-ID. A retention gap requires a status resync. Persist redacted progress, not token history. |
| Lifecycle | queued → running → succeeded, failed or cancelled. Retryable faults return to queued within an attempt limit. Expired leases permit reclaim. A compare-and-set selects one terminal result. Disconnect detaches a durable observer. Explicit authorized cancellation stops the job. |

Map bad input, missing session, denied scope, unavailable dependencies, quota and deadline to stable responses before headers. After SSE starts emit one typed terminal outcome and close. Handle split UTF-8, partial frames, upstream non-2xx, empty body, repeated terminal markers, idle heartbeats and slow consumers. Never claim a saved trace on an unacknowledged write. Keep WebSockets for demonstrated bidirectional needs.

### 5. Prove transport and compute independently

Inspect both root `infra/caddy/Caddyfile` and `sveltekit-frontend/docker/caddy/Caddyfile`. Determine the active mount, expanded frontend upstream, published TCP/UDP ports, certificate trust and actual browser negotiation. Test nested and shallow streaming routes, first-event delivery, retries and cancellation. Avoid blanket flush overrides. HTTP/3 at ingress says nothing about server-to-server gRPC. Capture actual method, request ID, HTTP/2 channel, deadline, status and result checksum.

Map `lib/server/atlas/contracts/atlas-custom-rpc-packet-v1.ts` to the existing business service. Preserve registry, optional LUT group, lineage, caller, call and execution IDs, idempotency key and digest formats. Protobuf carries typed control and small bounded payloads. Use approved Arrow/mmap handles for large immutable inputs, with owner, extent, bounds, checksum, device and lifetime validation. No raw pointers or caller-selected filesystem paths. Reserve removed tags and test old and new readers.

| Structure | Representation and check |
| --- | --- |
| Arrays | Map pgvector or validated BYTEA to contiguous row-major arrays. Declare shape, dtype, endianness, strides and ordinal epoch. FP32 is the numerical reference. |
| Links and stack | ACE links are revisioned references with cycle and depth limits. Tool frames have bounded depth, scoped permissions and cancellation cleanup. |
| Queue and hash table | Durable job state and outbox own retries. Scoped Valkey leases and revisioned hashes accelerate coordination and lookup. |
| Trees and heap | Map AST/CST indexed nodes to exact UTF-8 spans and symbol versions. Use a bounded top-K heap with a deterministic secondary ordinal. |
| Graphs | Preserve predicate, member role, edge ID and revision. Require CSR offsets of length rows + 1, first zero, monotone to nnz, in-range indices and aligned weights. Preserve n-ary membership in incidence arrays. |

Keep `atlas-rank-features-v1` in owner order. Validate 13 values per row and integer LSB0 masks 0–8191. Bit i describes column i. Zero measured values remain present. Missing entries remain absent. Reject high bits, unexpected non-finite values and stale map hashes. Broadcast an N×13 boolean mask for ATen. A separate row-eligibility mask has shape N×1. Keep 5D routing features separate. Use simdjson only for eligible complete payloads or reassembled NDJSON records. Verify the actual backend, compare to V8 plus schema validation, and benchmark end-to-end cost before setting a threshold.

### 6. Rank topic coverage without confusing it with readiness

Use versioned expected inventories per product, version and observation window. Count distinct qualified intersections with expected IDs. Duplicate captures cannot improve a numerator. Report capture provider, status, timestamps, page and chunk counts, version drift and exclusion reasons. Only an explicit Firecrawl receipt qualifies for the Firecrawl filter.

| Dimension | Weight | Expected unit |
| --- | ---: | --- |
| Official documentation | 20 | Required canonical page IDs |
| APIs and symbols | 15 | Required versioned API IDs |
| Current versions | 10 | Required product pins |
| EG2 coverage | 15 | Eligible expected chunk IDs |
| Ontology | 10 | Reviewed relation targets |
| Implementation | 15 | Expected API-to-source bindings |
| Executable examples | 10 | Named test cases |
| ACE readiness | 5 | Required context scenarios |

For each known dimension divide matched units by expected units. Sum weight times fraction for a score from 0 to 100. Unknown, unavailable or zero denominators leave the overall score null. Show partial counts and missing weight separately. Rank comparable complete scores descending with topic ID as tie-breaker. Show unmeasured topics separately. Example with 3 of 4 official pages and all other dimensions complete gives 95. A missing ontology inventory makes that score unknown. Measure DSPy, GEPA and OAK separately. Recommendations cite source, receipt and current task revision. Training, task completion and deployment remain separate decisions.

## Risks and rollout

Use successive gates for shadow comparison, internal read-only UI, durable jobs, bounded inference and native acceleration. Compare output, p50/p95, time to first token, retries, memory and refusal reasons on the same cohort. Disable the affected capability on isolation failure, invalid citations, duplicate terminal results or parity regression. Restore the last safe configuration, drain or cancel scoped jobs, rotate the affected cache namespace and preserve receipts. Never restore a query-only contextual cache. Unresolved decisions for the first audit include the mounted proxy configuration, available business RPC, durable job schema, target hardware and reviewed inventory denominators.
